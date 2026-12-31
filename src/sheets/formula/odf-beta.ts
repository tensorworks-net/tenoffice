// OpenFormula BETADIST extends the distribution beyond its interval and
// uses the scaled endpoints for the density. Excel checks x = 0 and x = 1
// first, so supply a normalized point in the interior only.
import type { Node } from './ast.ts';
import { LONGEST } from './named-array.ts';
import { tryParse } from './parse.ts';
import { print } from './print.ts';

const NAME = /^BETA\.?DIST$/i;

// C is the short cumulative call. D includes the optional sixth argument.
// M is Calc's Microsoft variant, with different errors outside the interval.
type Kind = 'C' | 'D' | 'M';
function expression(kind: Kind, args: readonly string[]): string {
  // An empty argument is zero, while a trailing bound that was never supplied is one.
  const omitted = args.reduce((bits, arg, i) => arg.trim() ? bits : bits | (1 << i), 0);
  const input = args.map((arg, i) => omitted & (1 << i) ? '0' : arg);
  const legacy = kind === 'C', marker = '_twBeta' + kind + args.length + (omitted ? '_' + omitted : '');
  const low = legacy ? 3 : 4, from = input[low] ?? '0', to = input[low + 1] ?? '1';
  const header = `LET(${marker},${input[0]},_twAlpha,${input[1]},_twShape,${input[2]},`
    + `_twLow,${from},_twHigh,${to},_twCdf,${legacy ? 'TRUE' : input[3]},`
    + `_twX,--${marker},_twA,--_twAlpha,_twB,--_twShape,_twL,--_twLow,_twH,--_twHigh,_twSpan,_twH-_twL,`;
  const end = (first: string, second: string) => `IF(${first}<1,#VALUE!,IF(${first}=1,${second},0))`;
  const pdf = `IF(_twX=_twL,${end('_twA', '_twB')},IF(_twX=_twH,${end('_twB', '_twA')},`
    + 'BETA.DIST((_twX-_twL)/_twSpan,_twA,_twB,FALSE)))/_twSpan';
  const cdf = 'BETA.DIST(_twX,_twA,_twB,TRUE,_twL,_twH)';
  const result = legacy ? cdf : `IF(_twCdf,${cdf},${pdf})`;
  if (kind === 'M') return header + 'IF((_twA<=0)+(_twB<=0)+(_twX<_twL)+(_twX>_twH),#VALUE!,'
    + `IF(_twSpan=0,#NUM!,${result})))`;
  return header + 'IF((_twA<=0)+(_twB<=0)+(_twSpan<=0),#VALUE!,IF(_twX<_twL,0,'
    + `IF(_twX>_twH,IF(_twCdf,1,0),${result}))))`;
}

export function calcBeta(formula: string): string {
  if (!/\bBETA\.?DIST\s*\(/i.test(formula) || /\b_tw\w+/i.test(formula) || formula.length > LONGEST) return formula;
  const tree = tryParse(formula);
  if (!tree) return formula;
  function change(node: Node): string | undefined {
    if (node.type !== 'call' || node.prefix || !node.name) return undefined;
    const name = node.name.toUpperCase();
    if ((name === 'LET' || name === 'LAMBDA') && node.args.slice(0, -1).some((arg) =>
      arg.type === 'name' && NAME.test(arg.name))) return print({ ...node, before: '', after: '' });
    if (!NAME.test(name)) return undefined;
    const kind = name === 'BETA.DIST' ? 'M' : node.args.length === 6 ? 'D' : 'C', count = kind === 'C' ? 3 : 4;
    if (node.args.length < count || node.args.length > count + 2) return undefined;
    // A literal point strictly inside ordinary bounds needs no extra expression.
    const [x, a, b] = node.args, low = node.args[count], high = node.args[count + 1];
    if (kind !== 'D' && x?.type === 'number' && x.value !== 0 && x.value !== 1 && a?.type === 'number' && a.value > 0
      && b?.type === 'number' && b.value > 0 && (low ? low.type === 'number' && low.value < x.value : x.value > 0)
      && (high ? high.type === 'number' && x.value < high.value : x.value < 1)) return undefined;
    const inputs = kind === 'D' ? [0, 1, 2, 5, 3, 4].map((i) => node.args[i]!) : node.args;
    return expression(kind, inputs.map((arg) => print(arg, change)));
  }
  const result = print(tree, change);
  return result.length <= LONGEST ? result : formula;
}

// Collapse only an unchanged translation when returning to Calc. References
// may have moved and users may have edited any of the six original inputs.
export function originalBeta(formula: string): string {
  if (!formula.includes('LET(_twBeta')) return formula;
  const tree = tryParse(formula);
  function restore(node: Node): string | undefined {
    if (node.type !== 'call' || node.name !== 'LET') return undefined;
    const first = node.args[0], marker = first?.type === 'name' && /^_twBeta([CDM])([3-6])(?:_(\d{1,2}))?$/.exec(first.name);
    if (!marker || node.args.length < 12) return undefined;
    const kind = marker[1] as Kind, legacy = kind === 'C', n = Number(marker[2]), omitted = Number(marker[3] ?? 0);
    if (n < (legacy ? 3 : 4) || n > (legacy ? 5 : 6)) return undefined;
    const args = (legacy ? [1, 3, 5, 7, 9] : [1, 3, 5, 11, 7, 9]).slice(0, n).map((i) => node.args[i]!);
    const shown = print({ ...node, before: '', after: '' });
    const inputs = (nested: boolean) => args.map((arg, i) => omitted & (1 << i) ? '' : print(arg, nested ? restore : undefined));
    if (shown !== expression(kind, inputs(false))) return undefined;
    const values = inputs(true);
    if (kind === 'D') return 'BETADIST(' + [...values.slice(0, 3), values[4] ?? '0', values[5] ?? '1', values[3]].join(',') + ')';
    return (legacy ? 'BETADIST(' : 'BETA.DIST(') + values.join(',') + ')';
  }
  return tree ? print(tree, restore) : formula;
}
