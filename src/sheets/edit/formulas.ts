// Formulas as people type them: with brackets left open, in small letters, with the separators of their country, and the
// number format that a cell gets from what its formula refers to.
import { entryOf } from '../../core/entries.ts';
import type { Node } from '../formula/ast.ts';
import { parse, tryParse, type FormulaError } from '../formula/parse.ts';
import { rewrite, tokenize, type Token } from '../formula/tokens.ts';
import type { Workbook } from '../model.ts';
import { isDateCode } from '../number/code.ts';
import { separatorsOf } from '../number/locale.ts';
import { areaName, parseArea, sameName } from '../refs.ts';

// ---- by country ----

const hasDecimalComma = (locale: string | undefined): boolean => locale !== undefined && separatorsOf(locale).decimal === ',';

// Where numbers have a decimal comma, a semicolon stands between arguments, and a backslash between the columns of an array.
const LOCAL = /"(?:[^"]|"")*"|'(?:[^']|'')*'|\[[^[\]]*(?:\[[^[\]]*\][^[\]]*)*\]|[{};,\\]/g;

function fromLocal(formula: string, locale: string | undefined): string {
  if (!hasDecimalComma(locale)) return formula;
  let depth = 0;
  return formula.replace(LOCAL, (part) => {
    if (part === '{') depth++;
    if (part === '}') depth--;
    return part === ',' ? '.' : part === ';' ? (depth ? ';' : ',') : part === '\\' && depth ? ',' : part;
  });
}

export function toLocal(formula: string, locale: string | undefined): string {
  if (!hasDecimalComma(locale)) return formula;
  let depth = 0;
  return rewrite(formula, ({ type, text }) => {
    if (type === '{') depth++;
    if (type === '}') depth--;
    return type === 'number' ? text.replace('.', ',') : type !== ',' ? text : depth ? '\\' : ';';
  });
}

// ---- tidying up ----

// The formula that someone means, without the '='. Throws a FormulaError, which says where, if that cannot be known.
export function readFormula(text: string, { names, sheets }: Pick<Workbook, 'names' | 'sheets'>, locale?: string): string {
  const formula = closed(fromLocal(text, locale).trim());
  parse(formula);
  const known = [...names.map(({ name }) => name), ...sheets.flatMap(({ tables = [] }) => tables.map(({ name }) => name))];
  const asDefined = (name: string): string => known.find((one) => sameName(one, name)) ?? name;
  return rewrite(formula, ({ type, text: part }) => {
    switch (type) {
      case 'function': case 'logical': case 'error': return part.includes('!') || part.includes("'") ? part : part.toUpperCase();
      case 'area': return areaName(parseArea(part)!);
      case 'name': return asDefined(part);
      case 'table': return asDefined(part.slice(0, part.indexOf('['))) + part.slice(part.indexOf('['));
      default: return part;
    }
  });
}

export type { FormulaError };

// With the brackets and quotes that are missing at its end.
function closed(formula: string): string {
  if (tryParse(formula)) return formula;
  const whole = (formula.match(/"/g)?.length ?? 0) % 2 ? `${formula}"` : formula, open: Token['type'][] = [];
  for (const { type } of tokenize(whole)) {
    if (type === '(' || type === '{') open.push(type);
    else if (type === ')' || type === '}') open.pop();
  }
  const result = whole + open.reverse().map((type) => (type === '(' ? ')' : '}')).join('');
  return tryParse(result) ? result : formula;
}

// ---- the format of the result ----

const GIVEN: Readonly<Record<string, string>> = {
  TODAY: 'm/d/yyyy', DATE: 'm/d/yyyy', EDATE: 'm/d/yyyy', NOW: 'm/d/yyyy h:mm', TIME: 'h:mm AM/PM',
};
const SAME = new Set([
  'SUM', 'MIN', 'MAX', 'AVERAGE', 'MEDIAN', 'SUBTOTAL', 'AGGREGATE', 'ROUND', 'ROUNDUP', 'ROUNDDOWN', 'ABS', 'IF', 'IFERROR',
  'SUMIF', 'SUMIFS', 'LARGE', 'SMALL', 'INT', 'TRUNC',
]);

// The number format that the result of a formula suggests: that of what it adds up. `codeAt` gives the one of a cell.
export function formatFor(
  formula: string, codeAt: (row: number, column: number, sheet: string | undefined) => string | undefined,
): string | undefined {
  const visit = (node: Node): string | undefined => {
    switch (node.type) {
      case 'area': return node.sheet?.book === undefined ? codeAt(node.from.row, node.from.column, node.sheet?.sheet) : undefined;
      case 'parentheses': return visit(node.inner);
      case 'unary': return visit(node.operand);
      case 'call': {
        const name = node.name?.toUpperCase() ?? '';
        if (entryOf(GIVEN, name)) return entryOf(GIVEN, name);
        if (!SAME.has(name)) return undefined;
        for (const arg of node.args) {
          const found = visit(arg);
          if (found) return found;
        }
        return undefined;
      }
      case 'binary': {
        const left = visit(node.left), right = visit(node.right);
        if (node.operator === '+') return left ?? right;
        if (node.operator === '-') return isDateCode(left) && isDateCode(right) ? undefined : left ?? right;
        // Of money and how many there are of it, it is money.
        if (node.operator === '*' || node.operator === '/') {
          return [left, right].find((code) => code !== undefined && !isDateCode(code) && !code.includes('%'));
        }
        return undefined;
      }
      default: return undefined;
    }
  };
  const node = tryParse(formula);
  return node && visit(node);
}
