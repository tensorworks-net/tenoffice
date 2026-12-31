// tdf#171682. In wildcard mode Calc consumes a tilde before any character,
// keeping a final unmatched tilde literally. Excel ignores that final escape.
// In an Excel criterion with neither * nor ? every tilde is literal.
import type { Node } from '../formula/ast.ts';
import { LONGEST } from '../formula/named-array.ts';
import { tryParse } from '../formula/parse.ts';
import { constantText, print } from '../formula/print.ts';

function mode(arg: Node | undefined, wanted: number): boolean {
  if (!arg) return false;
  if (arg.type === 'number') return arg.value === wanted;
  if (wanted !== 0) return false;
  return arg.type === 'logical' ? !arg.value : arg.type === 'call' && arg.name?.toUpperCase() === 'FALSE' && !arg.args.length;
}

function pattern(value: string, criterion: boolean, toExcel: boolean): string {
  if (criterion && !/[*?]/.test(value)) return toExcel ? value.replace(/~(.)/gsu, '$1') : value.replaceAll('~', '~~');
  let i = value.length;
  while (value[i - 1] === '~') i--;
  return (value.length - i) % 2 ? toExcel ? value + '~' : value.slice(0, -1) : value;
}

export function tildes(formula: string, toExcel: boolean): string {
  if (!formula.includes('~')) return formula;
  const tree = tryParse(formula);
  if (!tree) return formula;
  const literals = new Map<Node, string>();
  const result = print(tree, (node) => {
    if (node.type === 'text') return literals.get(node);
    if (node.type !== 'call' || node.prefix) return undefined;
    const { args } = node, name = node.name?.toUpperCase() ?? '';
    const mark = (arg: Node | undefined, criterion: boolean) => {
      if (arg?.type !== 'text' || !arg.value.includes('~')) return;
      const next = pattern(arg.value, criterion, toExcel);
      if (next !== arg.value) literals.set(arg, constantText(next));
    };
    if (/^(?:COUNT|SUM|AVERAGE)IF$/.test(name)) mark(args[1], true);
    else if (/^(?:COUNT|SUM|AVERAGE|MIN|MAX)IFS$/.test(name)) {
      for (let i = name === 'COUNTIFS' ? 1 : 2; i < args.length; i += 2) mark(args[i], true);
    } else if (name === 'SEARCH' || name === 'SEARCHB' || (name === 'MATCH' && mode(args[2], 0))
        || ((name === 'HLOOKUP' || name === 'VLOOKUP') && mode(args[3], 0))
        || (name === 'XMATCH' && mode(args[2], 2)) || (name === 'XLOOKUP' && mode(args[4], 2))) mark(args[0], false);
    return undefined;
  });
  return result.length <= LONGEST ? result : formula;
}
