// Calc's old CONVERT_OOO is a currency function (tdf#69539). Excel's
// EUROCONVERT depends on an optional add-in and rounds some currencies
// differently. Keep both the amount and the two currency codes editable.
import type { Node } from '../formula/ast.ts';
import { calcDecimals, EURO } from '../formula/euro.ts';
import { LONGEST } from '../formula/named-array.ts';
import { tryParse } from '../formula/parse.ts';
import { constantText, print } from '../formula/print.ts';

export const CURRENCY = /\b(?:CONVERT_OOO|EUROCONVERT)\s*\(/i;
const CODES = Object.keys(EURO);
const LOOKUP = `_twCodes,{${CODES.map(constantText)}},_twRates,{${Object.values(EURO).map(([rate]) => rate)}},`;
const DIGITS = `XLOOKUP(_twTarget,_twCodes,{${CODES.map(calcDecimals)}},#VALUE!)`;

function converted(name: string, args: readonly string[]): string {
  const old = name === 'CONVERT_OOO';
  const omitted = args.reduce((bits, arg, i) => arg.trim() ? bits : bits | (1 << i), 0);
  const amount = `_tw${old ? 'ConvertOOO' : 'Euro'}${args.length}_${omitted}`;
  const inputs = [amount, '_twSource', '_twTarget', '_twFull', '_twPlaces'];
  const values = args.map((arg, i) => inputs[i] + ',' + (omitted & (1 << i) ? '0' : arg)).join(',');
  const rate = (code: string) => `XLOOKUP(${code},_twCodes,_twRates${old ? '' : ',#VALUE!'})`;
  const header = `LET(${values},${LOOKUP}_twFrom,${rate('_twSource')},_twTo,${rate('_twTarget')},`;
  if (old) {
    const valid = '(EXACT(_twSource,"EUR")+EXACT(_twTarget,"EUR")=1)*EXACT(_twSource,UPPER(_twSource))*EXACT(_twTarget,UPPER(_twTarget))';
    return `${header}IF(${valid},${amount}/_twFrom*_twTo,NA()))`;
  }
  const places = args.length === 5;
  const euro = places ? `IF(_twSource="EUR",${amount},ROUND(${amount}/_twFrom,_twPlaces))` : `${amount}/_twFrom`;
  const rounded = `ROUND(_twResult,${DIGITS})`;
  const result = args.length >= 4 ? `IF(_twFull,_twResult,${rounded})` : rounded;
  const same = `IF((_twSource=_twTarget)*ISNUMBER(_twTo),${amount},${result})`;
  return `${header}_twResult,${euro}*_twTo,${places ? `IF(_twPlaces<3,#VALUE!,${same})` : same})`;
}

export function calcCurrency(formula: string): string {
  if (!CURRENCY.test(formula) || /\b_tw\w+/i.test(formula)) return formula;
  const tree = tryParse(formula);
  if (!tree) return formula;
  function change(node: Node): string | undefined {
    if (node.type !== 'call' || node.prefix || !node.name) return undefined;
    const name = node.name.toUpperCase(), count = node.args.length;
    if (name === 'CONVERT_OOO' ? count !== 3 : name !== 'EUROCONVERT' || count < 3 || count > 5) return undefined;
    return converted(name, node.args.map((arg) => print(arg, change)));
  }
  const result = print(tree, change);
  return result.length <= LONGEST ? result : formula;
}

// Use the original spelling on return to OpenFormula only if all of the
// generated calculation still matches. Edits to the expression itself win.
export function originalCurrency(formula: string): string {
  if (!/LET\(_tw(?:ConvertOOO|Euro)/.test(formula)) return formula;
  const tree = tryParse(formula);
  function restore(node: Node): string | undefined {
    if (node.type !== 'call' || node.name !== 'LET') return undefined;
    const marker = node.args[0];
    const parts = marker?.type === 'name' && /^_tw(ConvertOOO|Euro)([3-5])_(\d{1,2})$/.exec(marker.name);
    if (!parts) return undefined;
    const name = parts[1] === 'ConvertOOO' ? 'CONVERT_OOO' : 'EUROCONVERT';
    const n = Number(parts[2]), omitted = Number(parts[3]);
    if (node.args.length < 2 * n) return undefined;
    const args = Array.from({ length: n }, (_, i) => node.args[i * 2 + 1]!);
    const raw = args.map((arg, i) => omitted & (1 << i) ? '' : print(arg));
    if (print({ ...node, before: '', after: '' }) !== converted(name, raw)) return undefined;
    return `${name}(${args.map((arg, i) => omitted & (1 << i) ? '' : print(arg, restore))})`;
  }
  return tree ? print(tree, restore) : formula;
}
