// How much closer some letters stand to each other in the fonts of Office: To, AV, y and a full stop. Word sets them so where a
// document asks for it, and since 2023 every new one does. Text is 1% shorter by it, a letter in each line. Fonts with the
// same widths bring the same pairs; these are for the others that stand in for one, and for all until they have been loaded.
import { entryOf } from '../entries.ts';
import type { Font } from '../paint/scene.ts';
import { extra } from './extras.ts';
import type { FontFile } from './font-file.ts';
import { baseLetter, DIGITS, type OfficeFont, WIDTH_CHARACTERS } from './office-fonts.ts';
import { OFFICE_PAIRS } from './office-pairs-data.ts';

export const PAIRED = Array.from(WIDTH_CHARACTERS).filter((char) => /[\p{L}\p{N} .,;:'’‘“”"()/&!?–—-]/u.test(char)).join('');
const STEP = 8, NONE = 8;                  // of 2048; the digit for letters that stand as far apart as they are wide
const MOST = 40;                           // kinds of rows and of columns. More would hardly be nearer, and there are 64 digits
const PLAIN_FEATURES = ['-liga', '-clig', '-calt'];

// A row for each letter and a column for each one after it. Those that differ by no more than a step are written once: first
// which row and which column is whose, then how many columns there are, then the rows. A dash if there are no pairs.
export function writeKerning(font: Pick<FontFile, 'glyph' | 'shape' | 'measures'>): string {
  const width = (text: string, features: readonly string[]): number => font.shape(text, { features }).reduce((sum, { advance }) => sum + advance, 0);
  const closer = (text: string): number => ((width(text, [...PLAIN_FEATURES, '-kern']) - width(text, PLAIN_FEATURES)) * 2048) / font.measures.unitsPerEm;
  const all = Array.from(PAIRED), hasIt = (char: string): boolean => font.glyph(char.codePointAt(0)!) !== 0;
  const table = all.map((a) => all.map((b) => (hasIt(a) && hasIt(b) ? Math.max(-NONE, Math.min(63 - NONE, Math.round(closer(a + b) / STEP))) : 0)));
  if (table.every((row) => row.every((value) => !value))) return '-';
  const rows = kindsOf(table), columns = kindsOf(all.map((_, j) => rows.kinds.map((row) => row[j]!)));
  return [...rows.which, ...columns.which, columns.kinds.length, ...rows.kinds.flatMap((_, i) => columns.kinds.map((column) => column[i]! + NONE))].map((value) => DIGITS[value]).join('');
}

// Each list as one of a few that are nearly like it, and which: by no more than a step, and where there is none there is none
// in the other either. If these are too many, those are taken together that differ least.
function kindsOf(lists: readonly (readonly number[])[]): { readonly kinds: readonly (readonly number[])[]; readonly which: readonly number[] } {
  const groups: number[][] = [];
  for (const [i, list] of lists.entries()) {
    const like = groups.find(([first]) => lists[first!]!.every((value, j) => Math.abs(value - list[j]!) <= 1 && !value === !list[j]));
    if (like) like.push(i); else groups.push([i]);
  }
  const middle = (group: readonly number[]): number[] => lists[0]!.map((_, j) => group.reduce((sum, i) => sum + lists[i]![j]!, 0) / group.length);
  while (groups.length > MOST) {
    const middles = groups.map(middle);
    let least = Infinity, pair = [0, 1];
    for (const [a, first] of middles.entries()) {
      for (let b = a + 1; b < middles.length; b++) {
        const loss = first.reduce((sum, value, j) => sum + (value - middles[b]![j]!) ** 2, 0) / (1 / groups[a]!.length + 1 / groups[b]!.length);
        if (loss < least) [least, pair] = [loss, [a, b]];
      }
    }
    groups[pair[0]!]!.push(...groups.splice(pair[1]!, 1)[0]!);
  }
  return { kinds: groups.map((group) => middle(group).map(Math.round)), which: lists.map((_, i) => groups.findIndex((group) => group.includes(i))) };
}

export type Closer = (text: string) => number;   // in parts of the size, all pairs of a text together
const known = new Map<string, Closer | undefined>();

// Undefined if there are none, or not yet.
export function kerningOf({ family, bold = false, italic = false }: Pick<Font, 'family' | 'bold' | 'italic'>): Closer | undefined {
  const name = family.toLowerCase(), style = (bold ? 1 : 0) + (italic ? 2 : 0), key = `${style}${name}`;
  if (!known.has(key)) {
    const all = entryOf(OFFICE_PAIRS, name) ?? (extra('pairs') && (entryOf(extra('pairs')!, name) ?? ''));
    if (all === undefined) return undefined;
    // A style of which nothing is said is like the one that it is made of.
    const styles = all.split('/'), data = [style, style & 1, 0].map((i) => styles[i]).find(Boolean);
    known.set(key, data?.startsWith('=') ? kerningOf({ family: data.slice(1), bold, italic }) : data ? readKerning(data) : undefined);
  }
  return known.get(key);
}

// How wide a text is in a font of Office, if its letters are known, in parts of the size.
export function officeWidth(office: OfficeFont, font: Pick<Font, 'family' | 'bold' | 'italic'>, text: string, features: readonly string[] = []): number | undefined {
  if (features.includes('smcp')) return undefined;
  const width = office.width(text);
  return width === undefined || text.length < 2 || features.includes('-kern') ? width : width - (kerningOf(font)?.(text) ?? 0);
}

export function readKerning(data: string): Closer {
  if (data === '-') return () => 0;
  const digits = Array.from(data, (digit) => DIGITS.indexOf(digit)), count = PAIRED.length, wide = digits[2 * count]!, from = 2 * count + 1;
  const place = new Map(Array.from(PAIRED, (char, i) => [char, i]));
  return (text) => {
    let sum = 0, last: number | undefined;
    for (const char of baseLetter(text)) {
      const at = place.get(char);
      if (last !== undefined && at !== undefined) sum += digits[from + wide * digits[last]! + digits[count + at]!]! - NONE;
      last = at;
    }
    return (sum * STEP) / 2048;
  };
}
