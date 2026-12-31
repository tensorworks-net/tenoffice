// Calc's calendar includes dates before 1900. Only translate a date selector when the actual input needs it.
// Keep cell references live, and never repeat computed arguments (which could depend on RAND, for example).
import { applyAll } from '../../core/document/op.ts';
import { rewriteFormulas } from '../edit/table-cells.ts';
import type { Workbook } from '../model.ts';
import type { Node } from '../formula/ast.ts';
import { calcTimeOf, LAST_DATE, offsetOf, timeOf } from '../formula/dates.ts';
import { Directory } from '../formula/directory.ts';
import { isDateFormat, readNumber } from '../formula/input.ts';
import { tryParse } from '../formula/parse.ts';
import { constantText, print } from '../formula/print.ts';

export const DATE_PARTS = /\b(?:YEAR|MONTH|DAY|HOUR|MINUTE|SECOND)\s*\(/i;

export function withDateParts(book: Workbook): Workbook {
  const date1904 = book.calculation.date1904 === true, first = date1904 ? 0 : 61;
  let directory: Directory | undefined;
  const names = () => directory ??= new Directory(book, () => -1);

  function serialOf(arg: Node, sheet: number): number | undefined {
    const ref = arg.type === 'name' && !arg.sheet?.book ? names().findName(arg.name, sheet, arg.sheet)?.node : arg;
    if (ref?.type === 'number') return ref.value;
    if (ref?.type === 'unary' && ref.operand.type === 'number') return ref.operator === '-' ? -ref.operand.value : ref.operand.value;
    if (ref?.type !== 'area' || ref.to || ref.sheet?.book || ref.sheet?.last) return undefined;
    const index = ref.sheet?.sheet ? names().sheetIndex(ref.sheet.sheet) : sheet;
    const value = index === undefined ? undefined : book.sheets[index]?.grid.cell(ref.from.row, ref.from.column)?.value;
    return typeof value === 'number' ? value : undefined;
  }

  return applyAll(book, rewriteFormulas(book, (formula, { sheet }) => {
    if (sheet === undefined || !DATE_PARTS.test(formula)) return formula;
    const tree = tryParse(formula);
    if (!tree) return formula;
    return print(tree, (node) => {
      if (node.type !== 'call' || node.args.length !== 1 || node.prefix || !node.name) return undefined;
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
  }));
}
