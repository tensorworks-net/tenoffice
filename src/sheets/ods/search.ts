// With regular expressions enabled, Calc SEARCH can look for any of several
// words. An array of literal searches works in Excel without evaluating a
// pattern from the document.
import type { Node } from '../formula/ast.ts';
import { LONGEST } from '../formula/named-array.ts';
import { tryParse } from '../formula/parse.ts';
import { constantText, print } from '../formula/print.ts';

export const hasChoices = (formula: string): boolean => formula.includes('|') && /\bSEARCHB?\s*\(/i.test(formula);

function choices(name: string, words: readonly string[], rest: readonly Node[]): string | undefined {
  if (!/^SEARCHB?$/i.test(name) || words.length < 2 || rest.length < 1 || rest.length > 2) return undefined;
  if (words.some((word) => !word || word.length > 255 || !/^[\p{L}\p{M}\p{N} _-]+$/u.test(word))) return undefined;
  // An array in either of these slots has a separate answer for each element.
  if (!rest.every((arg) => arg.type === 'text' || arg.type === 'number' || (arg.type === 'area' && !arg.to))) return undefined;
  const source = rest.map((arg) => print(arg)).join(',');
  // AGGREGATE takes the smallest position, skipping misses. If all fail,
  // return SEARCH's own error, including an error from the referenced cell.
  return `LET(_twHits,${name}({${words.map(constantText).join(',')}},${source}),IFERROR(AGGREGATE(15,6,_twHits,1),INDEX(_twHits,1,1)))`;
}

export function calcSearch(formula: string): string {
  const tree = tryParse(formula);
  if (!tree) return formula;
  const result = print(tree, (node) => {
    if (node.type !== 'call' || !node.name || node.prefix || node.args[0]?.type !== 'text') return undefined;
    return choices(node.name, node.args[0].value.split('|'), node.args.slice(1));
  });
  return result.length <= LONGEST ? result : formula;
}

export function originalSearch(formula: string): string {
  if (!formula.includes('LET(_twHits,')) return formula;
  const tree = tryParse(formula);
  if (!tree) return formula;
  return print(tree, (node) => {
    if (node.type !== 'call' || node.name !== 'LET' || node.args.length !== 3) return undefined;
    const search = node.args[1];
    if (search?.type !== 'call' || !search.name || search.args[0]?.type !== 'array') return undefined;
    const words = search.args[0].rows[0], rest = search.args.slice(1);
    if (!words?.every((word) => typeof word === 'string') || choices(search.name, words, rest) !== print(node)) return undefined;
    return `${search.name}(${constantText(words.join('|'))},${rest.map((arg) => print(arg)).join(',')})`;
  });
}
