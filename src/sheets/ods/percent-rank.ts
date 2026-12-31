// Calc rounds a rank to significant digits. Excel truncates at a number of
// decimal places. Ask for all available places before rounding, including
// for ranks near zero. Excel does not have a native ROUNDSIG function.
import type { Node } from '../formula/ast.ts';
import { LONGEST } from '../formula/named-array.ts';
import { tryParse } from '../formula/parse.ts';
import { print } from '../formula/print.ts';

export const PERCENT_RANK = /\bPERCENTRANK(?:\.INC|\.EXC)?\s*\(/i;
const NAME = /^PERCENTRANK(?:\.INC|\.EXC)?$/i;

function translated(name: string, data: string, point: string, significance?: string): string {
  const digits = significance === undefined ? '3' : `INT(${significance || '0'})`;
  return `LET(_twPoint,${point},_twRank,${name}(${data},_twPoint,308),_twDigits,${digits},`
    + 'IF(_twDigits<1,#VALUE!,IF(ISNA(_twPoint),_twPoint,IFNA(IF(_twRank=0,0,'
    + 'LET(_twPlaces,_twDigits-1-INT(LOG10(_twRank)),IF(_twPlaces>308,#NUM!,ROUND(_twRank,_twPlaces)))),#VALUE!))))';
}

export function calcRanks(formula: string): string {
  if (!PERCENT_RANK.test(formula) || /\b_tw\w+/i.test(formula)) return formula;
  const tree = tryParse(formula);
  if (!tree) return formula;
  function change(node: Node): string | undefined {
    if (node.type !== 'call' || !node.name || node.prefix || !NAME.test(node.name) || node.args.length > 3) return undefined;
    const [data, point, significance] = node.args;
    if (!data || !point || data.type === 'missing' || point.type === 'missing') return undefined;
    return translated(node.name, print(data, change), print(point, change), significance && print(significance, change));
  }
  const result = print(tree, change);
  return result.length <= LONGEST ? result : formula;
}

export function originalRanks(formula: string): string {
  if (!formula.includes('LET(_twPoint,')) return formula;
  const tree = tryParse(formula);
  function restore(node: Node): string | undefined {
    if (node.type !== 'call' || node.name !== 'LET' || node.args.length !== 7) return undefined;
    const [marker, point, , rank, , digits] = node.args;
    if (marker?.type !== 'name' || marker.name !== '_twPoint' || rank?.type !== 'call' || !rank.name || !NAME.test(rank.name)) return undefined;
    const data = rank.args[0], requested = digits?.type === 'call' && digits.name === 'INT' ? digits.args[0] : undefined;
    if (!data || !point || print({ ...node, before: '', after: '' }) !== translated(rank.name, print(data), print(point), requested && print(requested))) return undefined;
    const args = [data, point, ...(requested ? [requested] : [])];
    return `${rank.name}(${args.map((item) => print(item, restore))})`;
  }
  return tree ? print(tree, restore) : formula;
}
