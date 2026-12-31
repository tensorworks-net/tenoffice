// Older Calc conversion factors can differ even when Excel has the same
// symbol. Match both supplied units before applying a factor. Changing the
// amount still works in Excel, and editing a unit never reuses a stale rate.
import { isRichText, plainText } from '../../core/text/text.ts';
import type { Node } from '../formula/ast.ts';
import { findUnit } from '../formula/functions/units.ts';
import { LONGEST } from '../formula/named-array.ts';
import { tryParse } from '../formula/parse.ts';
import { constantText, print } from '../formula/print.ts';
import { shiftDecimal } from '../formula/shown.ts';
import type { Grid } from '../grid.ts';

export const MEASURE = /\bCONVERT\s*\(/i;

function symbol(arg: Node, grid: Grid): string | undefined {
  const value = arg.type === 'text' ? arg.value : arg.type === 'area' && !arg.to && !arg.sheet
    ? grid.cell(arg.from.row, arg.from.column)?.value : undefined;
  return typeof value === 'string' ? value : isRichText(value) ? plainText(value) : undefined;
}

// Calc writes fifteen significant digits with decimal half-up rounding.
// The floating-point BTU-to-calorie ratio is just below a decimal half.
function factor(value: number): string {
  const places = 14 - Math.floor(Math.log10(value));
  return constantText(shiftDecimal(Math.round(shiftDecimal(value, places)), -places));
}

function measured(args: readonly string[], from: string, to: string): string | undefined {
  const a = findUnit(from, true), b = findUnit(to, true), x = findUnit(from), y = findUnit(to);
  const call = 'CONVERT(_twMeasure,_twFrom,_twTo)';
  const heading = `LET(_twMeasure,${args[0]},_twFrom,${args[1]},_twTo,${args[2]},`;
  if ((!a || !b || a.kind !== b.kind) && (!x || !y || x.kind !== y.kind)) {
    // Calc's Err:502 maps to #VALUE! for incompatible or unknown units.
    return `${heading}IF(ISNA(_twMeasure)+ISNA(_twFrom)+ISNA(_twTo),NA(),IFNA(${call},#VALUE!)))`;
  }
  if (a && b && x && y && a.size === x.size && b.size === y.size) return undefined;
  const result = a && b && a.kind === b.kind ? `_twMeasure*${factor(a.size / b.size)}` : '#VALUE!';
  return heading + `_twFirst,${constantText(from)},_twLast,${constantText(to)},`
    + `IF(EXACT(_twFrom,_twFirst)*EXACT(_twTo,_twLast),${result},${call}))`;
}

export function calcMeasures(formula: string, grid: Grid): string {
  if (!MEASURE.test(formula) || /\b_tw\w+/i.test(formula)) return formula;
  const tree = tryParse(formula);
  if (!tree) return formula;
  function change(node: Node): string | undefined {
    if (node.type !== 'call' || node.prefix || node.name?.toUpperCase() !== 'CONVERT' || node.args.length !== 3
      || node.args.some((arg) => arg.type === 'missing')) return undefined;
    const from = symbol(node.args[1]!, grid), to = symbol(node.args[2]!, grid);
    if (from === undefined || to === undefined) return undefined;
    const args = node.args.map((arg) => print(arg, change));
    return measured(args, from, to) ?? `${node.name}(${args})`;
  }
  const result = print(tree, change);
  return result.length <= LONGEST ? result : formula;
}

export function originalMeasures(formula: string): string {
  if (!formula.includes('LET(_twMeasure,')) return formula;
  const tree = tryParse(formula);
  function restore(node: Node): string | undefined {
    if (node.type !== 'call' || node.name !== 'LET' || (node.args.length !== 7 && node.args.length !== 11)) return undefined;
    const [marker, amount, , source, , target, , from, , to] = node.args;
    if (marker?.type !== 'name' || marker.name !== '_twMeasure') return undefined;
    const args = [amount!, source!, target!];
    // Excel may save a small factor with leading zeros instead of an exponent.
    const numeric = (part: Node) => part.type === 'number' ? constantText(part.value) : undefined;
    const expected = measured(args.map((arg) => print(arg, numeric)), from?.type === 'text' ? from.value : '', to?.type === 'text' ? to.value : '');
    if (!expected || print({ ...node, before: '', after: '' }, numeric) !== expected) return undefined;
    return `CONVERT(${args.map((arg) => print(arg, restore))})`;
  }
  return tree ? print(tree, restore) : formula;
}
