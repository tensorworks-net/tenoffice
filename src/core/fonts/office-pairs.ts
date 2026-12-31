// How much closer some letters stand to each other in the fonts of Office: To, AV, y and a full stop. Word sets them so where a
// document asks for it, and since 2023 every new one does. Text is up to 1% shorter by it, a letter in each line. Fonts with the
// same widths bring the same pairs; these are for the others that stand in for one, and for all until they have been loaded.
import { entryOf } from '../entries.ts';
import type { Font } from '../paint/scene.ts';
import { extra } from './extras.ts';
import { baseLetter, DIGITS, WIDTH_CHARACTERS } from './office-characters.ts';
import { OFFICE_PAIRS } from './office-pairs-data.ts';

export const PAIRED = Array.from(WIDTH_CHARACTERS).filter((char) => /[\p{L}\p{N} .,;:'’‘“”"()/&!?–—-]/u.test(char)).join('');
export const SLIDE_PAIRED = PAIRED + '\u2010\u037e';
export const STEP = 12, NONE = 12;         // of 2048; the digit for letters that stand as far apart as they are wide

export type Closer = (text: string) => number;   // in parts of the size, all pairs of a text together
const known = new Map<string, Closer | undefined>();

// One-based so row and column zero can break a pair at an unlisted letter.
export function pairPlaces(letters: string): Uint8Array {
  const index = new Uint8Array(1 + Math.max(...Array.from(letters, (c) => c.charCodeAt(0))));
  for (let i = 0; i < letters.length; i++) index[letters.charCodeAt(i)] = i + 1;
  return index;
}
const letterIndex = pairPlaces(PAIRED);

// Undefined if there are none, or not yet.
export function kerningOf({ family, bold = false, italic = false }: Pick<Font, 'family' | 'bold' | 'italic'>): Closer | undefined {
  const name = family.toLowerCase(), style = (bold ? 1 : 0) + (italic ? 2 : 0), key = `${style}${name}`;
  if (!known.has(key)) {
    const data = entryOf(OFFICE_PAIRS, name) ?? (extra('pairs') && (entryOf(extra('pairs')!, name) ?? ''));
    if (data === undefined) return undefined;
    known.set(key, data.startsWith('=') ? kerningOf({ family: data.slice(1), bold, italic }) : data ? readKerning(data, style) : undefined);
  }
  return known.get(key);
}

// Letters that nearly all others stand as close to are of one kind before another letter, and of one after it. First is
// written which letter is of which kind, before and after, then for regular/bold/italic/both how close each kind stands to
// each. A style of which nothing is said is like the one that it is made of; one without any such pairs is a dash.
// tools/fonts/letter-pairs.ts writes it.
export function readKerning(data: string, style = 0): Closer {
  const count = PAIRED.length, tables = data.slice(2 * count).split('/'), table = [style, style & 1, 0].map((i) => tables[i]).find(Boolean) ?? '-';
  if (table === '-') return () => 0;
  const read = (digits: string): number[] => Array.from(digits, (digit) => DIGITS.indexOf(digit));
  const kinds = read(data.slice(0, 2 * count)), closer = read(table), wide = Math.max(...kinds.slice(count)) + 1;
  const rows = new Uint16Array(count + 1), cols = new Uint8Array(count + 1);
  for (let i = 0; i < count; i++) {
    rows[i + 1] = 1 + wide * kinds[i]!;
    cols[i + 1] = kinds[i + count]!;
  }
  return (text) => {
    const letters = baseLetter(text);
    let sum = 0, row = 0;
    for (let i = 0; i < letters.length; i++) {
      const at = letterIndex[letters.charCodeAt(i)] ?? 0;
      if (row && at) sum += closer[row - 1 + cols[at]!]! - NONE;
      row = rows[at]!;
    }
    return (sum * STEP) / 2048;
  };
}
