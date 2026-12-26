// Which parts of two texts are the same: whole paragraphs first, and words where these differ.
import { align, isMarker, pairAlike, withoutChance } from '../../../core/text/edit/index.ts';
import type { Table } from '../../model.ts';
import type { Tokenizer, Tokens, Token } from './tokens.ts';

// For each token of the first the index of the same in the second, or -1.
export function match(a: Tokens, b: Tokens, tokenizer: Tokenizer, tableLikeness: (a: Table, b: Table) => number): Int32Array {
  const found = new Int32Array(a.all.length).fill(-1);
  // Paragraphs with hardly anything in them tell nothing between others that are not the same.
  const weigh = ({ weight }: Tokens['blocks'][number]): number => (weight > 5 ? Infinity : weight);
  const blocks = withoutChance(align(a.blocks.map(({ key }) => key), b.blocks.map(({ key }) => key)), b.blocks.length, (i) => weigh(a.blocks[i]!), (j) => weigh(b.blocks[j]!));
  let from = 0, start = 0; // where the tokens begin that are not known yet
  const compare = (to: number, end: number): void => {
    if (from < to && start < end) words(a.all, b.all, from, to, start, end, tokenizer, tableLikeness).forEach((j, i) => { if (j >= 0) found[from + i] = start + j; });
  };
  for (const [i, j] of blocks.entries()) {
    if (j < 0) continue;
    const [one, other] = [a.blocks[i]!, b.blocks[j]!];
    compare(one.from, other.from);
    for (let k = 0; k < one.to - one.from; k++) found[one.from + k] = other.from + k;
    [from, start] = [one.to, other.to];
  }
  compare(a.all.length, b.all.length);
  keepPairs(a.all, b.all, found);
  keepLast(a.all, b.all, found);
  return found;
}

function words(a: readonly Token[], b: readonly Token[], from: number, to: number, start: number, end: number, tokenizer: Tokenizer, tableLikeness: (a: Table, b: Table) => number): Int32Array {
  const some = a.slice(from, to), others = b.slice(start, end), keys = some.map(({ key }) => key), otherKeys = others.map(({ key }) => key);
  // Of tables, those that are alike count as the same one.
  const tables = some.flatMap(({ block }, i) => (block?.type === 'table' ? [i] : [])), otherTables = others.flatMap(({ block }, j) => (block?.type === 'table' ? [j] : []));
  for (const [i, j] of pairAlike(tables.length, otherTables.length, (i, j) => tableLikeness(some[tables[i]!]!.block as Table, others[otherTables[j]!]!.block as Table))) {
    keys[tables[i]!] = otherKeys[otherTables[j]!] = tokenizer.unlikeAny();
  }
  // Between paragraphs, two are never the same by chance, nor are others less the same because of them.
  const found = align(keys, otherKeys);
  return withoutChance(found, others.length, (i) => (some[i]!.block ? (found[i]! < 0 ? 0 : Infinity) : some[i]!.weight), (j) => (others[j]!.block ? 0 : others[j]!.weight));
}

// ---- what has to go together ----

// The start and the end of fields and of controls, each other's index.
export function partners(tokens: readonly Token[]): Map<number, number> {
  const result = new Map<number, number>(), open = new Map<string, number[]>();
  for (const [index, { inline, block }] of tokens.entries()) {
    const embed = inline?.embed ?? block;
    if (!embed || !isMarker(embed)) continue;
    const kind = embed.type.replace(/(?:Start|End)$/, '');
    if (embed.type.endsWith('Start')) open.set(kind, [...(open.get(kind) ?? []), index]);
    else {
      const start = open.get(kind)?.pop();
      if (start !== undefined) result.set(start, index).set(index, start);
    }
  }
  return result;
}

// Both ends of a field or control stay, or neither. If it goes or comes, so does all that is in it: what stayed might be in
// one that goes and one that comes, which would cross. Not so for controls around paragraphs, of which there is one version only.
function keepPairs(a: readonly Token[], b: readonly Token[], found: Int32Array): void {
  const own = partners(a), other = partners(b);
  if (!own.size && !other.size) return;
  const back = new Int32Array(b.length).fill(-1);
  found.forEach((j, i) => { if (j >= 0) back[j] = i; });
  const part = (i: number): boolean => {
    const j = found[i]!;
    if (j < 0) return false;
    found[i] = back[j] = -1;
    return true;
  };
  const settle = (tokens: readonly Token[], pairs: ReadonlyMap<number, number>, others: ReadonlyMap<number, number>, to: Int32Array, partAt: (index: number) => boolean): boolean => {
    let any = false;
    for (const [start, end] of pairs) {
      if (start > end) continue;
      const one = to[start]!, two = to[end]!;
      if (one >= 0 && two >= 0 && others.get(one) === two) continue;
      any = partAt(start) || any;
      any = partAt(end) || any;
      if (tokens[start]!.inline) for (let i = start + 1; i < end; i++) any = partAt(i) || any;
    }
    return any;
  };
  while (settle(a, own, other, found, part) || settle(b, other, own, back, (j) => back[j]! >= 0 && part(back[j]!)) || breakLines(a, b, back, other, part));
}

// Around paragraphs, a control of the second is there for whoever rejects it all as well, if anything of the first is in it. There
// too it cannot begin or end in the middle of a paragraph, so what comes after it in that is not the same.
function breakLines(a: readonly Token[], b: readonly Token[], back: Int32Array, pairs: ReadonlyMap<number, number>, part: (index: number) => boolean): boolean {
  let any = false;
  for (const index of pairs.keys()) {
    if (!b[index]!.block || back[index]! >= 0) continue;
    const next = back.subarray(index).find((i) => i >= 0) ?? a.length;
    if (next === a.length || next === 0 || !isInLine(a[next - 1]!)) continue;
    for (let i = next; i < a.length && (i === next || isInLine(a[i - 1]!)); i++) any = part(i) || any;
  }
  return any;
}

// Whether a paragraph goes on after it.
export const isInLine = ({ runs, inline }: Token): boolean => runs !== undefined || inline !== undefined;

// The last paragraph of a text cannot go, unless it goes as a whole, after another that stays.
function keepLast(a: readonly Token[], b: readonly Token[], found: Int32Array): void {
  const last = a.findLastIndex(({ mark }) => mark), other = b.findLastIndex(({ mark }) => mark);
  if (last < 0 || other < 0 || found[last]! >= 0 || found.includes(other) || a[last]!.key !== b[other]!.key) return;
  // Nor is it the same if its beginning stays in front of a control that comes: see `breakLines`.
  let line = last;
  while (line > 0 && isInLine(a[line - 1]!)) line--;
  const begins = Math.max(-1, ...found.subarray(line, last));
  if (begins >= 0 && b.slice(begins, other).some(({ block }) => block)) return;
  // Whatever stays has to be before both.
  if (found.every((j, i) => j < 0 || (i < last && j < other))) found[last] = other;
}
