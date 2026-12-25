// Text from a file that does not say how it is encoded: plain text, CSV, HTML without a declaration.
import { encodingOf } from './codepage.ts';

export interface DecodedFile {
  readonly text: string;                   // without the byte order mark
  readonly encoding: string;               // TextDecoder's name for it
  readonly certain: boolean;               // it has a mark, or it is valid UTF-8 with more than ASCII in it
}

export const decode = (data: Uint8Array, encoding: string): string => {
  try {
    return new TextDecoder(encoding).decode(data);
  } catch { // an encoding that nobody knows
    return new TextDecoder('windows-1252').decode(data);
  }
};

export function decodeFile(data: Uint8Array): DecodedFile {
  const marked = byMark(data);
  if (marked) return { text: decode(data, marked), encoding: marked, certain: true };
  const wide = withoutMark(data);
  if (wide) return { text: decode(data, wide), encoding: wide, certain: false };
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
    return { text, encoding: 'utf-8', certain: text.length !== data.length };
  } catch {
    const encoding = guess(data);
    return { text: decode(data, encoding), encoding, certain: false };
  }
}

export function byMark(data: Uint8Array): string | undefined {
  if (data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) return 'utf-8';
  if (data[0] === 0xff && data[1] === 0xfe) return 'utf-16le';
  if (data[0] === 0xfe && data[1] === 0xff) return 'utf-16be';
  return undefined;
}

// UTF-16 has a zero in every other byte wherever it is ASCII.
export function withoutMark(data: Uint8Array): string | undefined {
  const head = data.subarray(0, 2000), zeros = [0, 0];
  for (let i = 0; i < head.length; i++) if (!head[i]) zeros[i & 1]!++;
  const most = head.length * 0.2;
  if (zeros[1]! > most && zeros[0]! * 10 < zeros[1]!) return 'utf-16le';
  return zeros[0]! > most && zeros[1]! * 10 < zeros[0]! ? 'utf-16be' : undefined;
}

// The old encodings, the likelier ones first.
const CANDIDATES = [1252, 1251, 1250, 932, 936, 949, 950, 1253, 1255, 1256, 1254, 20866, 866].map(encodingOf);
const SAMPLE = 20_000;                     // bytes that are looked at, from the first one that is not ASCII

// The one in which the text looks most like words.
function guess(data: Uint8Array): string {
  const first = Math.max(0, data.findIndex((byte) => byte > 127) - 100);
  const sample = data.subarray(first, first + SAMPLE);
  let best = CANDIDATES[0]!, most = -Infinity;
  for (const encoding of CANDIDATES) {
    const score = likeness(new TextDecoder(encoding).decode(sample));
    if (score > most) [best, most] = [encoding, score];
  }
  return best;
}

// Letters of other alphabets that come in words of their own are likely, as are kana and hangul; signs in the middle of a
// word, capitals after small letters, and characters that nobody uses are not.
function likeness(text: string): number {
  let score = 0, count = 0;
  let before = '', beforeKind = '';
  for (const character of text) {
    const kind = kindOf(character);
    if (character > '\x7f') {
      count++;
      if (kind === 'bad') score -= 10;
      else if (kind === 'han') score += beforeKind === 'hangul' ? -2 : 1.6; // two bytes made one character
      else if (kind === 'hangul') score += beforeKind === 'han' ? -2 : 2.2;
      else if (kind === 'kana') score += 2.2;
      else if (kind === 'sign') score += /\p{L}/u.test(before) ? -0.5 : 0.3;
      else {
        const same = beforeKind === kind || !before || !/\p{L}/u.test(before) || (kind === 'latin' && beforeKind === 'ascii');
        score += same ? 1 : -1;
        if (/\p{Ll}/u.test(before) && /\p{Lu}/u.test(character)) score -= 2;
        if (kind === 'latin' && beforeKind === 'latin') score -= 1; // two accents in a row are rare
      }
    } else if (kind === 'ascii' && beforeKind && beforeKind !== 'ascii' && beforeKind !== 'latin' && beforeKind !== 'sign') score -= 1;
    before = character;
    beforeKind = kind;
  }
  return count ? score / count : 0;
}

function kindOf(character: string): string {
  const code = character.codePointAt(0)!;
  if (code < 0x80) return /[a-z]/i.test(character) ? 'ascii' : '';
  if (code === 0xfffd || (code < 0xa0) || (code >= 0xe000 && code < 0xf900) || (code >= 0xff61 && code < 0xffa0)) return 'bad';
  if (code >= 0x3040 && code < 0x3100) return 'kana';
  if (code >= 0xac00 && code < 0xd7a4) return 'hangul';
  if (code >= 0x3000 && code < 0x20000) return code < 0x3040 || (code >= 0x4e00 && code < 0xa000) || code >= 0xff00 ? 'han' : 'bad';
  if (!/\p{L}/u.test(character)) return 'sign';
  if (code < 0x250) return 'latin';
  if (code < 0x400) return 'greek';
  if (code < 0x530) return 'cyrillic';
  if (code < 0x600) return 'hebrew';
  return code < 0x700 ? 'arabic' : 'other';
}
