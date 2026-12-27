// Texts in SYLK: ESC and two characters stand for one that is not ASCII, and a semicolon is doubled.
import { entryOf } from '../../core/entries.ts';

// ESC N and a letter with an accent, as in T.61.
const ACCENTS: Readonly<Record<string, string>> = {
  A: '\u0300', B: '\u0301', C: '\u0302', D: '\u0303', H: '\u0308', J: '\u030a', K: '\u0327',
};
const LETTERS = new Map(
  ['aÆ', 'cª', 'iØ', 'kº', 'qæ', 'sð', 'yø', '{ß', 'lÞ', '|þ', '!¡', '#£', '%¥', "'§", '+«', '0°', '1±', '2²', '3³', '5µ', '6¶',
    '7·', ';»', '<¼', '=½', '>¾', '?¿'].map(([code = '', letter = '']) => [code, letter]),
);

export function decodeText(text: string): string {
  if (!text.includes('\x1b')) return text;
  return text
    .replace(/\x1bN([ABCDHJK])(.)/g, (_, accent: string, letter: string) => (letter + entryOf(ACCENTS, accent)!).normalize('NFC'))
    .replace(/\x1bN(.)/g, (_, code: string) => LETTERS.get(code) ?? code)
    .replace(/\x1b([ -/])([0-?])/g, (_, high: string, low: string) =>
      String.fromCharCode(((high.charCodeAt(0) & 15) << 4) | (low.charCodeAt(0) & 15)),
    );
}

// A line break is ESC, space and colon. A literal ESC is ESC, ! and a semicolon, which must itself be doubled.
export const encodeText = (text: string): string =>
  text.replaceAll('\x1b', '\x1b!;').replaceAll(';', ';;').replaceAll('\0', '\x1b 0').replace(/\r\n?|\n/g, '\x1b :');
