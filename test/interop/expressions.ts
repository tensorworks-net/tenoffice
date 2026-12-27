// Compare formula contents even when the calculated value is unchanged. Keep
// the expected OpenFormula spellings independent of the exporter.
import { isDeepStrictEqual } from 'node:util';
import { chain, type Node } from '../../src/sheets/formula/ast.ts';
import { tryParse } from '../../src/sheets/formula/parse.ts';
import type { Workbook } from '../../src/sheets/model.ts';
import { parseArea } from '../../src/sheets/refs.ts';
import { tableNames } from '../../src/sheets/xlsx/formula.ts';

const aliases = new Map(Object.entries({
  'BETA.INV': 'BETAINV', 'BINOM.DIST': 'BINOMDIST', 'BINOM.INV': 'CRITBINOM',
  'CHISQ.DIST.RT': 'CHIDIST', 'CHISQ.INV.RT': 'CHIINV', 'CHISQ.TEST': 'CHITEST',
  'CONFIDENCE.NORM': 'CONFIDENCE', 'COVARIANCE.P': 'COVAR', 'ERFC.PRECISE': 'ERFC',
  'EXPON.DIST': 'EXPONDIST', 'F.DIST.RT': 'FDIST', 'F.INV.RT': 'FINV',
  'GAMMA.DIST': 'GAMMADIST', 'GAMMA.INV': 'GAMMAINV', 'GAMMALN.PRECISE': 'GAMMALN',
  'LOGNORM.INV': 'LOGINV', 'MODE.SNGL': 'MODE', 'NORM.DIST': 'NORMDIST',
  'NORM.INV': 'NORMINV', 'NORM.S.INV': 'NORMSINV', 'PERCENTILE.INC': 'PERCENTILE',
  'PERCENTRANK.INC': 'PERCENTRANK', 'POISSON.DIST': 'POISSON', 'QUARTILE.INC': 'QUARTILE',
  'RANK.EQ': 'RANK', 'STDEV.P': 'STDEVP', 'STDEV.S': 'STDEV', 'T.INV.2T': 'TINV',
  'VAR.P': 'VARP', 'VAR.S': 'VAR', 'WEIBULL.DIST': 'WEIBULL', 'Z.TEST': 'ZTEST',
}));

export function compareFormulas(before: Workbook, after: Workbook, target: string): (a: string, b: string) => boolean {
  const odf = target === 'ods' || target === 'fods';
  const tables = tableNames(before), saved = tableNames(after);
  const shortened = new Map<string, string>();
  if (target === 'xlsx') for (const { name } of before.sheets)
    if (name.length > 31) shortened.set(name, name.slice(0, 31));

  function expression(node: Node, original: boolean): unknown {
    const inner = (child: Node) => expression(child, original);
    switch (node.type) {
      case 'parentheses': return inner(node.inner);
      case 'number': case 'logical': case 'text': return [node.type, node.value];
      case 'error': {
        // Excel 2021 retains the address of a deleted sheet only in the two
        // binary formats. Don't accept a new #REF! in place of a live cell.
        const text = (node.text ?? node.value).toUpperCase();
        const lost = original && target === 'xlsx' && text.startsWith('#REF!') && parseArea(text.slice(5));
        return [node.type, node.value, lost ? '#REF!' : text];
      }
      case 'array': return [node.type, node.rows];
      case 'missing': return [node.type];
      case 'unary': case 'postfix': return [node.type, node.operator, inner(node.operand)];
      case 'binary': {
        // A sum may contain thousands of terms. The space between two ranges
        // is an intersection operator and survives this comparison.
        const { first, operations } = chain(node);
        return [node.type, inner(first), operations.map((op) => [op.operator, inner(op.right)])];
      }
      case 'call': {
        const name = node.name?.toUpperCase(), args = node.args.map(inner);
        if (odf && name === 'BETA.DIST' && !node.prefix && args.length >= 4) {
          if (!node.args[4] || node.args[4].type === 'missing') args[4] = ['number', 0];
          if (!node.args[5] || node.args[5].type === 'missing') args[5] = ['number', 1];
        }
        const fn = odf && name && !node.prefix ? aliases.get(name) ?? name : name;
        return [node.type, fn, node.prefix, node.callee && inner(node.callee), args];
      }
      case 'name': case 'area': case 'table': {
        const prefix = node.sheet;
        const sheet = prefix?.sheet && !prefix.book
          ? [shortened.get(prefix.sheet) ?? prefix.sheet, prefix.last && (shortened.get(prefix.last) ?? prefix.last)]
          : prefix;
        if (node.type === 'area') return [node.type, sheet, node.whole, node.from, node.to];
        if (node.type === 'name') return [node.type, sheet, node.name, node.quoted, node.prefix];
        const table = node.table?.toUpperCase();
        if (target === 'xlsx' && table && !sheet && !node.from && !node.parts.length && tables.has(table) && saved.has(table))
          return ['name', undefined, node.table, undefined, undefined];
        return [node.type, sheet, node.table, node.parts, node.from, node.to];
      }
    }
  }

  return (a, b) => {
    if (a === b) return true;
    const left = tryParse(a), right = tryParse(b);
    return !!left && !!right && isDeepStrictEqual(expression(left, true), expression(right, false));
  };
}
