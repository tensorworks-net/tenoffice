// What single characters ask of layout: which of a style's fonts sets them, and how capitals are made.
import type { TextStyle } from '../layout.ts';

export type FontRole = 'latin' | 'other' | 'eastAsian' | 'complex' | 'symbol';

// Which font takes a character, by where it is in Unicode: ECMA-376 part 1, 17.3.2.26, as Word does it. The ranges are
// contiguous, each from its start to the next. In those with a `hint`, a run may ask for the East Asian font.
const RANGES: readonly (readonly [start: number, role: FontRole, hint?: true])[] = [
  [0x0000, 'latin'], [0x0080, 'other'], [0x02b0, 'other', true], [0x0500, 'other'], [0x0590, 'complex'],   // Hebrew to Myanmar
  [0x10a0, 'other'], [0x1100, 'eastAsian'], [0x1200, 'other'], [0x1780, 'complex'], [0x1800, 'other'], [0x1950, 'complex'],
  [0x1c80, 'other'],
  [0x2000, 'other', true], [0x2c00, 'other'], [0x2e80, 'eastAsian'], [0xa4d0, 'other'], [0xa840, 'complex'], [0xa960, 'eastAsian'],
  [0xa980, 'complex'],
  [0xab30, 'other'], [0xac00, 'eastAsian'], [0xe000, 'other', true], [0xf900, 'eastAsian'], [0xfb00, 'other', true],
  [0xfb1d, 'complex'],
  [0xfe00, 'other'], [0xfe30, 'eastAsian'], [0xfe70, 'complex'], [0xff00, 'eastAsian'], [0xfff0, 'other'], [0x10000, 'other'],
  [0x10800, 'complex'],
  [0x16fe0, 'eastAsian'], [0x1bca0, 'other'], [0x1e800, 'complex'], [0x1f000, 'eastAsian'],
];
// Letters of the Latin-1 range that Chinese and Japanese character sets have too.
const SHARED = new Set('¡¤§¨ª\u00ad¯°±²³´¶·¸¹º¼½¾¿×÷'.split('').map((char) => char.charCodeAt(0)));

const roles = new Uint8Array(0x10000); // 0 is unknown yet; else 1 + the index of the range
function rangeOf(code: number): number {
  let low = 0, high = RANGES.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (RANGES[middle]![0] <= code) low = middle;
    else high = middle - 1;
  }
  return low;
}

export function fontRole(code: number, hint?: 'eastAsian' | 'complex'): FontRole {
  if (code < 0x80) return 'latin';
  let index: number;
  if (code < 0x10000) index = (roles[code] ||= rangeOf(code) + 1) - 1;
  else index = rangeOf(code);
  const [, role, hinted] = RANGES[index]!;
  return hint === 'eastAsian' && (hinted || SHARED.has(code)) ? 'eastAsian' : role;
}

// Those a style does not name are as for Latin letters.
export const familyFor = ({ font }: TextStyle, role: FontRole): string =>
  (role === 'other' ? font.other : role === 'latin' ? undefined : font[role]) ?? font.latin;

// Capitals a letter for a letter, as Word makes them: ß stays, for positions in the text must not move.
export function capitals(text: string, language?: string): string {
  const upper = language && /^(tr|az|lt|el)/.test(language) ? text.toLocaleUpperCase(language) : text.toUpperCase();
  if (upper.length === text.length) return upper;
  let out = '';
  for (const char of text) {
    const one = char.toUpperCase();
    out += one.length === char.length ? one : char;
  }
  return out;
}

export const SMALL_CAPITALS = 0.8; // the size of small capitals

// How many letters there are for letter spacing to follow: marks belong to the letter they stand on, and what is not seen,
// like an optional hyphen, has none.
const UNSEEN = /^[\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]+$/;
// Characters that never join with the ones beside them, dashes, quotation marks and arrows too.
export const PLAIN = /^[\x20-\xac\xae-\u02ff\u0370-\u0482\u048a-\u058f\u05d0-\u05ea\u0620-\u064a\u0660-\u066f\u0671-\u06d3\u2010-\u2027\u2030-\u205e\u20a0-\u20bf\u2100-\u2bff\u3000-\u3029\u3030-\u3098\u309b-\u3163\u3165-\u4dbf\u4e00-\u9fff\uac00-\ud7a3\uff01-\uff9d]*$/;
export function letterCount(text: string): number {
  if (PLAIN.test(text)) return text.length;
  let count = 0;
  for (const letter of graphemes(text)) if (!UNSEEN.test(letter)) count++;
  return count;
}

// What a reader takes for one letter: with its accents, a flag, a family of emoji.
let segmenter: Intl.Segmenter | undefined;
export const letterSegments = (text: string): Intl.Segments => (segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' })).segment(text);
export function* graphemes(text: string): Generator<string> {
  if (PLAIN.test(text)) { yield* text; return; }
  for (const { segment } of letterSegments(text)) yield segment;
}

// Those that break and those that do not.
export const countSpaces = (text: string): number => {
  let count = 0;
  for (let i = 0; i < text.length; i++) if (text[i] === ' ' || text[i] === '\u00a0') count++;
  return count;
};
