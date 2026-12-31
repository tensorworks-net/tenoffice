// Excel's Analysis ToolPak refuses a multi-cell reference even in a legacy
// array formula. Unary plus supplies the array of values, including text,
// without applying a numeric conversion to each item.
import type { Node } from '../formula/ast.ts';
import { categoryOf, inputsOf } from '../formula/functions/index.ts';
import { tryParse } from '../formula/parse.ts';
import { print } from '../formula/print.ts';

// Calc itself rejects arrays in these optional arguments (places, suffix,
// upper limit, initial guess, day-count basis, etc.). Keep the error.
function scalarFrom(name: string, count: number): number {
  if (name === 'ACCRINT') return 6;
  if (name === 'YEARFRAC' || name === 'XIRR' || name === 'COMPLEX' || name === 'DELTA' || name === 'GESTEP' || name === 'ERF'
    || /^(?:BIN|OCT|DEC|HEX)2(?:BIN|OCT|HEX)$/.test(name) || (categoryOf(name) === 'bonds' && !name.startsWith('TBILL')))
    return count - 1;
  return count;
}

export function addInInputs(formula: string, matrix: boolean): string {
  if (!(matrix && formula.includes(':')) && !/\b(?:TRUE|FALSE|ERF)\b/i.test(formula)) return formula;
  const tree = tryParse(formula);
  let changed = false;
  function change(node: Node): string | undefined {
    if (node.type !== 'call' || node.prefix || !node.name) return undefined;
    const name = node.name.toUpperCase(), params = inputsOf(name)?.params;
    if (!params?.some((param) => param.refusesRanges)) return undefined;
    const range = (arg: Node, i: number) => matrix && arg.type === 'area' && arg.to && params[i]?.refusesRanges;
    if (matrix && node.args.some((arg, i) => range(arg, i) && i >= scalarFrom(name, params.length))) return undefined;
    // Calc treats an explicitly omitted upper limit as the one-argument ERF.
    const omit = name === 'ERF' && node.args.length === 2 && node.args[1]?.type === 'missing';
    const args = omit ? node.args.slice(0, 1) : node.args;
    const prefixes = args.map((arg, i) => {
      if (range(arg, i)) return '+';
      // Excel's add-ins reject logical literals. Calc passes them as 1 and 0.
      if (params[i]?.refusesRanges && (arg.type === 'logical' || (arg.type === 'call' && !arg.prefix && !arg.args.length && /^(?:TRUE|FALSE)$/i.test(arg.name ?? '')))) return '--';
      return '';
    });
    if (!omit && !prefixes.some(Boolean)) return undefined;
    changed = true;
    return `${node.name}(${args.map((arg, i) => prefixes[i] + print(arg, change)).join(',')})`;
  }
  if (!tree) return formula;
  const result = print(tree, change);
  return changed ? result : formula;
}
