// The text of Lotus' programs: labels, which begin with a sign for where they stand, and the two character sets of its own.
import { decode } from '../../core/package/encoding.ts';
import { decodeDos, type DosPage } from '../../core/package/dos.ts';
import type { Side } from './book.ts';

const SIDES: Readonly<Record<number, Side>> = { 0x22: 'right', 0x5e: 'center', 0x5c: 'fill' }; // " ^ \
export const sideOf = (sign: number): Side => SIDES[sign];

export interface Label { readonly text: string; readonly side?: Side }

// What a cell shows of `^Total`: Total, in the middle. An apostrophe is for the usual side.
export function labelOf(text: string): Label {
  const side = sideOf(text.charCodeAt(0));
  return side ? { text: text.slice(1), side } : { text: /^['|]/.test(text) ? text.slice(1) : text };
}

// To the first zero, if there is one.
export function untilZero(data: Uint8Array): Uint8Array {
  const end = data.indexOf(0);
  return end < 0 ? data : data.subarray(0, end);
}

// ---- the Lotus International Character Set, of the first versions ----

// Latin-1 but for these; those before are accents to go over the next letter, and signs for the screen.
const LICS = 'ƒ¡¢£“¥₧§¤©ª«Δπ≥÷°±²³„µ¶•™¹º»¼½≤¿';
const LICS_OTHERS: Readonly<Record<number, string>> = { 0x95: 'ı', 0x9b: '…', 0x9f: '←', 0xd7: 'Œ', 0xdd: 'Ÿ', 0xf7: 'œ', 0xfd: 'ÿ', 0xff: '\xa0' };

export function decodeLics(data: Uint8Array): string {
  let text = '';
  for (const byte of data) text += byte >= 0xa0 && byte < 0xc0 ? LICS[byte - 0xa0]! : LICS_OTHERS[byte] ?? String.fromCharCode(byte);
  return text;
}

// ---- the Lotus Multi-Byte Character Set, of all since ----

// A byte below 32 says which code page the character after it is of. One page needs no such byte, and the file says which.
const PAGES: Readonly<Record<number, DosPage | string>> = {
  0x01: 850, 0x02: 851, 0x03: 'windows-1255', 0x04: 'windows-1256', 0x05: 'windows-1251', 0x06: 852, 0x08: 'windows-1254', 0x0b: 'windows-874',
  0x10: 'shift_jis', 0x11: 'euc-kr', 0x12: 'big5', 0x13: 'gbk',
};
const CONTROL = 0x0f, UNICODE = 0x14, NO_ZERO = 0xf6, FIRST_WIDE = 0x10;

// The only characters below 32 that text can have: a tab, and the ends of lines.
const breakOf = (code: number): string => (code === 9 || code === 10 || code === 13 ? String.fromCharCode(code) : '');

export function decodeLmbcs(data: Uint8Array, usual = 1): string {
  let text = '';
  for (let at = 0; at < data.length;) {
    const byte = data[at]!;
    if (byte >= 0x20 && byte < 0x80) {
      text += String.fromCharCode(byte);
      at++;
    } else if (byte === UNICODE) {
      const high = data[at + 1] ?? 0, low = data[at + 2] ?? 0;
      text += String.fromCharCode(high === NO_ZERO ? low << 8 : (high << 8) | low); // a zero would be the end of the text
      at += 3;
    } else if (byte === CONTROL) {         // and the character that it stands before, moved out of the way by 32
      text += breakOf((data[at + 1] ?? 0) - 32);
      at += 2;
    } else {
      const isSaid = byte < 0x20, group = isSaid ? byte : usual, page = PAGES[group];
      if (page === undefined) {
        text += breakOf(byte);
        at++;
        continue;
      }
      if (isSaid) at++;
      // Of the wide ones a character of one byte has the byte for its page twice
      const isShort = group >= FIRST_WIDE && isSaid && data[at] === byte;
      if (isShort) at++;
      const length = group >= FIRST_WIDE && !isShort ? 2 : 1, character = data.subarray(at, at + length);
      text += typeof page === 'number' ? decodeDos(character, page) : decode(character, page);
      at += length;
    }
  }
  return text;
}
