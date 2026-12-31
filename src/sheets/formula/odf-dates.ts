// Dates in a Calc workbook that Excel would read differently. Express the same day
// in both calendars, even when Calc uses a year before Excel's first supported date.
import type { Node } from './ast.ts';
import { calcDate, fromSerial, offsetOf, toSerial } from './dates.ts';
import { isDateFormat, readNumber } from './input.ts';
import { tryParse } from './parse.ts';
import { constantText, print } from './print.ts';

function numberOf(node: Node): number | undefined {
  if (node.type === 'missing') return 0;
  if (node.type === 'number') return node.value;
  if (node.type === 'unary' && node.operand.type === 'number' && node.operator !== '@')
    return node.operator === '-' ? -node.operand.value : node.operand.value;
  return undefined;
}

// Return a replacement only for constant arguments where the two applications disagree.
export function differentDate(node: Node, date1904: boolean): number | '#VALUE!' | undefined {
  if (node.type !== 'call' || node.prefix) return undefined;
  const name = node.name?.toUpperCase(), [first] = node.args;
  if (name === 'DATE' && node.args.length === 3) {
    if (first?.type === 'missing') return '#VALUE!';
    const [year, month, day] = node.args.map(numberOf);
    if (year === undefined || month === undefined || day === undefined) return undefined;
    const serial = calcDate(year, month, day, date1904);
    if (serial === undefined) return '#VALUE!';
    const full = year < 1900 ? year + 1900 : year, start = full + Math.floor((month - 1) / 12);
    if (Number.isInteger(year) && Number.isInteger(month) && Number.isInteger(day)
      && full <= 9999 && start >= (date1904 ? 1904 : 1900) && start <= 9999 && Math.abs(month) < 32767 && day >= -32767
      && serial >= 0 && serial === toSerial(full, month, day, date1904)) return undefined;
    return serial;
  }
  if ((name !== 'DATEVALUE' && name !== 'VALUE') || node.args.length !== 1 || first?.type !== 'text') return undefined;
  const calc = readNumber(first.value, date1904, true), excel = readNumber(first.value, date1904);
  if (!isDateFormat(calc?.format) && !isDateFormat(excel?.format)) return undefined;
  if (!calc) return '#VALUE!';
  if (calc.value !== excel?.value) return name === 'DATEVALUE' ? Math.floor(calc.value) : calc.value;
  return undefined;
}

export const DATE_INPUT = /\b(?:DATE|DATEVALUE|VALUE)\s*\(/i;
export function calcDates(formula: string, date1904 = false): string {
  if (!DATE_INPUT.test(formula)) return formula;
  const tree = tryParse(formula);
  if (!tree) return formula;
  let changed = false;
  const converted = print(tree, (node) => {
    const serial = differentDate(node, date1904);
    if (serial === undefined || node.type !== 'call') return undefined;
    changed = true;
    if (serial === '#VALUE!') {
      // A bare error is a typed cell in ODS. Keep the call and its original inputs,
      // including any references in the other two positions of DATE(,month,day).
      const first = node.args[0]!;
      return print({ ...node, before: '', after: '' }, (arg) => arg !== first ? undefined
        : first.type === 'missing' ? serial : print({ ...first, before: '', after: '' }) + '+#VALUE!');
    }
    const { year, month, day } = fromSerial(Math.floor(serial) + offsetOf(date1904) - offsetOf(true), true);
    // A 400-year shift preserves leap years and avoids both the Excel leap day and its year limits.
    const cycles = year < 1904 || year > 9999 ? Math.floor((year - 2000) / 400) : 0;
    const date = `DATE(${year - cycles * 400},${month},${day})`;
    const shift = cycles * 146097 + (serial - Math.floor(serial));
    return shift === 0 ? date : `(${date}${shift > 0 ? '+' : ''}${constantText(shift)})`;
  });
  return changed ? converted : formula;
}
