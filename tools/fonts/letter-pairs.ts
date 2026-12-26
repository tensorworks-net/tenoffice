// Writes how close the letters of a font stand to each other as src/core/fonts/office-pairs.ts reads it: small, for every
// page loads it. So it is right where text needs it: a pair counts as much as it occurs, "To" more than "Qw". In a text the
// widths are off by a hundredth of a percent then.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DIGITS } from '../../src/core/fonts/office-characters.ts';
import { NONE, PAIRED, STEP } from '../../src/core/fonts/office-pairs.ts';
import type { FontFile } from '../../src/core/fonts/files/index.ts';

export type Pairs = Float64Array;          // of all letters of PAIRED with all, by the first and then the second
export type Kerned = Pick<FontFile, 'glyph' | 'shape' | 'measures'>;

const LETTERS = Array.from(PAIRED), COUNT = LETTERS.length, NOTHING = 3e-10;

const scaled = (values: Pairs): Pairs => { const sum = values.reduce((all, value) => all + value, 0); return values.map((value) => value / sum); };

// How often each occurs, of a million pairs in 76 documents of the corpus, and then a little for those that did not, by how
// often their letters do.
const SHARES: Pairs = (() => {
  const counts = JSON.parse(readFileSync(join(import.meta.dirname, 'letter-pairs.json'), 'utf8')) as Record<string, number>;
  const seen = scaled(Float64Array.from({ length: COUNT ** 2 }, (_, i) => counts[LETTERS[Math.floor(i / COUNT)]! + LETTERS[i % COUNT]!] ?? 0));
  const before = new Float64Array(COUNT), after = new Float64Array(COUNT);
  for (const [i, share] of seen.entries()) { before[Math.floor(i / COUNT)]! += share; after[i % COUNT]! += share; }
  return scaled(seen.map((share, i) => 0.8 * share + 0.15 * before[Math.floor(i / COUNT)]! * after[i % COUNT]! + 0.05 / COUNT ** 2));
})();

const PLAIN = ['-liga', '-clig', '-calt'];
export function pairsOf(font: Kerned): Pairs {
  const width = (text: string, features: readonly string[]): number => font.shape(text, { features }).reduce((sum, { advance }) => sum + advance, 0);
  const there = LETTERS.map((char) => font.glyph(char.codePointAt(0)!) !== 0);
  return Float64Array.from({ length: COUNT ** 2 }, (_, i) => {
    const a = Math.floor(i / COUNT), b = i % COUNT, text = LETTERS[a]! + LETTERS[b]!;
    return there[a] && there[b] ? (width(text, [...PLAIN, '-kern']) - width(text, PLAIN)) / font.measures.unitsPerEm : 0;
  });
}

// How far the widths of a text would be off with the pairs of one font for those of another, in parts of the size for each letter.
export const apart = (one: Pairs, other: Pairs): number => one.reduce((sum, value, i) => sum + SHARES[i]! * Math.abs(value - other[i]!), 0);

// For regular, bold, italic and both; those that are not there are left open. With so many kinds of letters at most.
export function writeKerning(styles: readonly (Pairs | undefined)[], most = 16): string {
  const there = styles.filter((pairs) => pairs?.some((value) => Math.abs(value) * 2048 >= STEP / 2)) as Pairs[];
  if (!there.length) return '-';
  // All styles beside each other, so that the kinds do for each of them.
  const rows = kindsOf(LETTERS.map((_, a) => there.flatMap((pairs) => LETTERS.map((_, b) => [pairs[a * COUNT + b]!, SHARES[a * COUNT + b]!] as const))), most);
  const before = (pairs: Pairs, b: number): Weighted[] => mixed(rows, LETTERS.map((_, a) => [[pairs[a * COUNT + b]!, SHARES[a * COUNT + b]!]])).flat();
  const columns = kindsOf(LETTERS.map((_, b) => there.flatMap((pairs) => before(pairs, b))), most);
  const table = (pairs: Pairs): string => mixed(rows, LETTERS.map((_, a) => mixed(columns, LETTERS.map((_, b) => [[pairs[a * COUNT + b]!, SHARES[a * COUNT + b]!]])).flat())).flat()
    .map(([value]) => DIGITS[Math.max(0, Math.min(DIGITS.length - 1, Math.round((value * 2048) / STEP) + NONE))]).join('');
  const tables = styles.map((pairs) => (!pairs ? '' : there.includes(pairs) ? table(pairs) : '-'));
  while (!tables.at(-1)) tables.pop();
  return `${[...rows, ...columns].map((kind) => DIGITS[kind]).join('')}${tables.join('/')}`;
}

type Weighted = readonly [value: number, share: number];
const mix = ([a, first]: Weighted, [b, second]: Weighted): Weighted => (first + second ? [(a * first + b * second) / (first + second), first + second] : [0, 0]);

// The lists of each kind as one.
const mixed = (kinds: readonly number[], lists: readonly (readonly Weighted[])[]): Weighted[][] => Array.from({ length: Math.max(...kinds) + 1 }, (_, kind) =>
  lists.filter((_, i) => kinds[i] === kind).reduce<Weighted[]>((sum, list) => list.map((value, i) => mix(sum[i] ?? [0, 0], value)), []));

// Which lists are nearly alike: the two whose union costs least become one, as long as there are too many kinds or it costs nothing.
function kindsOf(lists: readonly (readonly Weighted[])[], most: number): number[] {
  const kinds = lists.map((list, i) => ({ list, of: [i] }));
  const loss = (one: readonly Weighted[], other: readonly Weighted[]): number =>
    one.reduce((sum, [a, first], i) => { const [b, second] = other[i]!; return first + second ? sum + ((first * second) / (first + second)) * (a - b) ** 2 : sum; }, 0);
  const losses = kinds.map((one, a) => kinds.map((other, b) => (b < a ? loss(one.list, other.list) : Infinity)));
  while (true) {
    let least = Infinity, a = 1, b = 0;
    for (const [i, row] of losses.entries()) for (let j = 0; j < i; j++) if (row[j]! < least) [least, a, b] = [row[j]!, i, j];
    if (least > NOTHING && kinds.length <= most) break;
    const [gone] = kinds.splice(a, 1), kept = kinds[b]!;
    kinds[b] = { list: kept.list.map((value, i) => mix(value, gone!.list[i]!)), of: [...kept.of, ...gone!.of] };
    losses.splice(a, 1);
    for (const row of losses) row.splice(a, 1);
    for (const [i, { list }] of kinds.entries()) if (i !== b) losses[Math.max(i, b)]![Math.min(i, b)] = loss(list, kinds[b]!.list);
  }
  const result = lists.map(() => 0);
  for (const [kind, { of }] of kinds.entries()) for (const i of of) result[i] = kind;
  return result;
}
