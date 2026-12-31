// These OpenFormula arguments depend on the types and values in other cells. The whole book
// must be available before translating them. Ordinary dates and unrecognized expressions stay intact.
import { applyAll } from '../../core/document/op.ts';
import { rewriteFormulas } from '../edit/table-cells.ts';
import type { Workbook } from '../model.ts';
import type { Node } from '../formula/ast.ts';
import { calcTimeOf, LAST_DATE, offsetOf, timeOf } from '../formula/dates.ts';
import { Directory } from '../formula/directory.ts';
import { isDateFormat, readNumber } from '../formula/input.ts';
import { LONGEST } from '../formula/named-array.ts';
import { calcDates, DATE_INPUT, differentDate } from '../formula/odf-dates.ts';
import { tryParse } from '../formula/parse.ts';
import { constantText, print } from '../formula/print.ts';
import { numericCriteria, SINGLE_TEST } from './numeric-criteria.ts';
import { calcRanks, PERCENT_RANK } from './percent-rank.ts';
import { calcSearch, hasChoices } from './search.ts';
import { calcCharacters, CHARACTERS } from './characters.ts';
import { calcDatabase, DATABASE } from './database-criteria.ts';
import { calcCount, countInput, type SearchSettings } from './criteria.ts';
import { calcCurrency, CURRENCY } from './currency.ts';
import { BLANK_TEST, blankLookup, LOOKUP_KEY, lookupKeys } from './lookups.ts';
import { tildes } from './tilde.ts';
import { calcMeasures, MEASURE } from './units.ts';

const DATE_PARTS = /\b(?:YEAR|MONTH|DAY|HOUR|MINUTE|SECOND)\s*\(/i;

export const usesTypedInputs = (formula: string): boolean => DATE_PARTS.test(formula) || LOOKUP_KEY.test(formula) || DATE_INPUT.test(formula) || BLANK_TEST.test(formula) || countInput(formula)
  || formula.includes('~') || hasChoices(formula) || SINGLE_TEST.test(formula) || PERCENT_RANK.test(formula) || DATABASE.test(formula)
  || CHARACTERS.test(formula) || CURRENCY.test(formula) || MEASURE.test(formula);

export function withTypedInputs(book: Workbook, settings: SearchSettings): Workbook {
  const date1904 = book.calculation.date1904 === true, first = date1904 ? 0 : 61;
  let directory: Directory | undefined;
  const names = () => directory ??= new Directory(book, () => -1);
  const conditional = numericCriteria(book, (name) => names().sheetIndex(name));
  const lookup = lookupKeys(book, (name) => names().sheetIndex(name));

  function serialOf(arg: Node, sheet: number): number | undefined {
    const ref = arg.type === 'name' && !arg.sheet?.book ? names().findName(arg.name, sheet, arg.sheet)?.node : arg;
    if (ref?.type === 'number') return ref.value;
    if (ref?.type === 'call') {
      const date = differentDate(ref, date1904);
      return typeof date === 'number' ? date : undefined;
    }
    if (ref?.type === 'unary' && ref.operand.type === 'number') return ref.operator === '-' ? -ref.operand.value : ref.operand.value;
    if (ref?.type !== 'area' || ref.to || ref.sheet?.book || ref.sheet?.last) return undefined;
    const index = ref.sheet?.sheet ? names().sheetIndex(ref.sheet.sheet) : sheet;
    const value = index === undefined ? undefined : book.sheets[index]?.grid.cell(ref.from.row, ref.from.column)?.value;
    return typeof value === 'number' ? value : undefined;
  }

  return applyAll(book, rewriteFormulas(book, (formula, { sheet, row, column }) => {
    if (sheet === undefined) return formula;
    const counts = countInput(formula, settings.partial || settings.emptyArrays.size > 0);
    if (!counts && !usesTypedInputs(formula)) return formula;
    if (settings.wildcards) formula = tildes(formula, true);
    if (settings.regex && hasChoices(formula)) formula = calcSearch(formula);
    if (PERCENT_RANK.test(formula)) formula = calcRanks(formula);
    if (row !== undefined && settings.regex && !settings.partial && DATABASE.test(formula)) formula = calcDatabase(formula, book.sheets[sheet]!.grid);
    if (row !== undefined && CHARACTERS.test(formula)) formula = calcCharacters(formula, book.sheets[sheet]!.grid);
    if (row !== undefined && MEASURE.test(formula)) formula = calcMeasures(formula, book.sheets[sheet]!.grid);
    if (CURRENCY.test(formula)) formula = calcCurrency(formula);
    if (BLANK_TEST.test(formula)) {
      const test = tryParse(formula);
      return test && book.sheets[sheet] ? blankLookup(test, book.sheets[sheet]) ?? formula : formula;
    }
    const single = !settings.partial && SINGLE_TEST.test(formula) && !formula.includes('_twTest,');
    if (!counts && !single && !DATE_PARTS.test(formula) && !LOOKUP_KEY.test(formula)) return calcDates(formula, date1904);
    const tree = tryParse(formula);
    if (!tree) return formula;
    const typed = print(tree, (node) => {
      if (node.type !== 'call' || node.prefix || !node.name) return undefined;
      if (counts && /^COUNTIFS?$/i.test(node.name)) {
        const page = book.sheets[sheet]!, matrix = row !== undefined && !!page.grid.cell(row, column)?.array;
        const replacement = calcCount(node, page.name, matrix, settings);
        if (replacement !== undefined) return replacement;
      }
      if (single && /^(?:COUNT|SUM)IF$/i.test(node.name)) return conditional(node, sheet);
      if (node.args.length !== 1) return lookup(node, sheet);
      const name = node.name.toUpperCase();
      if (!/^(YEAR|MONTH|DAY|HOUR|MINUTE|SECOND)$/.test(name)) return undefined;
      const arg = node.args[0]!;
      const literal = arg.type === 'text' ? readNumber(arg.value, date1904, true) : undefined;
      if (literal && !isDateFormat(literal.format)) return undefined;
      const serial = literal ? literal.value : serialOf(arg, sheet);
      if (serial === undefined) return undefined;
      const source = literal ? constantText(serial) : print(arg);
      const ordinary = serial < LAST_DATE + 1 - offsetOf(date1904);
      if (name === 'HOUR' || name === 'MINUTE' || name === 'SECOND') {
        const part = name === 'HOUR' ? 'hour' : name === 'MINUTE' ? 'minute' : 'second';
        if (serial >= 0 && ordinary && calcTimeOf(serial)[part] === timeOf(serial)[part]) return undefined;
        const time = `MOD(${source},1)`;
        if (name === 'SECOND') return `SECOND(${time})`;
        return name === 'HOUR' ? `INT(${time}*24)` : `MOD(INT(${time}*1440),60)`;
      }
      if ((serial >= first && ordinary) || Math.abs(serial) > 100_000_000) return undefined;
      // Each 400-year Gregorian cycle contains 146097 days. Project the day onto the first
      // complete cycle after Excel's leap-day bug, then put back whole centuries for YEAR.
      const days = `INT(${source})${first ? '-61' : ''}`;
      const projected = `${name}(MOD(${days},146097)${first ? '+61' : ''})`;
      if (name !== 'YEAR') return projected;
      // Calc numbers the year before AD 1 as -1.
      const firstYear = -693593 - offsetOf(date1904);
      return `(${projected}+400*INT((${days})/146097)-(INT(${source})<${firstYear}))`;
    });
    return calcDates(single && typed.length > LONGEST ? formula : typed, date1904);
  }));
}
