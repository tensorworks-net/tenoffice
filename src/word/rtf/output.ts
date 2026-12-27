// What a file is made of while it is written: text in ASCII, and data as hexadecimal digits.
import { entryOf } from '../../core/entries.ts';
import { concat } from '../../core/ole/records.ts';

const DIGITS = new TextEncoder().encode('0123456789abcdef'), PER_LINE = 128;

export class Output {
  readonly #parts: Uint8Array[] = [];
  #text = '';

  add(text: string): void {
    this.#text += text;
    if (this.#text.length > 65536) this.#flush();
  }

  // Data, with a line's end now and then, for programs that read a line at a time.
  hex(data: Uint8Array): void {
    this.#flush();
    const digits = new Uint8Array(data.length * 2 + Math.floor(Math.max(0, data.length - 1) / PER_LINE));
    let at = 0;
    for (let i = 0; i < data.length; i++) {
      if (i && i % PER_LINE === 0) digits[at++] = 10;
      digits[at++] = DIGITS[data[i]! >> 4]!;
      digits[at++] = DIGITS[data[i]! & 15]!;
    }
    this.#parts.push(digits);
  }

  append(other: Output): void {
    this.#flush();
    other.#flush();
    for (const part of other.#parts) this.#parts.push(part);
  }

  #flush(): void {
    if (this.#text) this.#parts.push(new TextEncoder().encode(this.#text));
    this.#text = '';
  }

  take(): Uint8Array<ArrayBuffer> {
    this.#flush();
    return concat(this.#parts);
  }
}

// ---- characters ----

const WORDS: Readonly<Record<string, string>> = {
  '\t': '\\tab ', '\v': '\\line ', '\f': '\\page ', '\x0e': '\\column ', '\n': "\\'0a", '\u00a0': '\\~', '\u00ad': '\\-', '\u2011': '\\_', '\\': '\\\\', '{': '\\{', '}': '\\}',
  '\u200c': '\\zwnj ', '\u200d': '\\zwj ', '\u200e': '\\ltrmark ', '\u200f': '\\rtlmark ', '\u200b': '\\zwbo ',
};
const LATIN = '€\0‚ƒ„…†‡ˆ‰Š‹Œ\0Ž\0\0‘’“”•–—˜™š›œ\0žŸ';

// The character in the code page of Western Europe, which programs that know no Unicode take instead.
function latinByte(code: number): number | undefined {
  if (code >= 0xa0 && code <= 0xff) return code;
  const at = LATIN.indexOf(String.fromCharCode(code));
  return at < 0 || code < 0xa0 ? undefined : 0x80 + at;
}

// Text as it stands in a file, whose \uc is 1: after each character by its number there is one that stands in for it.
export function escapeRtf(text: string): string {
  return text.replace(/[^ -[\]-z|~]/g, (letter) => {
    const word = entryOf(WORDS, letter);
    if (word !== undefined) return word;
    const code = letter.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) return '';
    const byte = latinByte(code);
    return `\\u${code > 0x7fff ? code - 0x10000 : code}${byte === undefined ? '?' : `\\'${byte.toString(16)}`}`;
  });
}

// Word 2021 reads the fallback of \u in a document variable and misreads even its own \'0d\'0a as "da".
// Give it a paragraph break for each kind of line ending, retaining lone CR and LF through Unicode.
export const escapeVariable = (text: string): string => text.replace(/\r\n?|\n|[^\r\n]+/g, (part) =>
  part === '\r\n' ? '\\par ' : part === '\r' ? '\\u13\\par ' : part === '\n' ? '\\u10\\par ' : escapeRtf(part));

// A name in one of the tables at the start of a file. Word counts bytes there: after a character by its number it leaves out one that
// ends the word, and one more, whatever they are. So `\u246\'f6` leaves "f6" in the name, and `\u246?r` takes a letter from it.
export const escapeName = (name: string): string => name.replace(/[^ -[\]-z|~]/g, (letter) => {
  const code = letter.charCodeAt(0);
  if (code < 0x20 || code === 0x7f) return '';
  return code < 0x7f ? `\\'${code.toString(16)}` : `\\u${code > 0x7fff ? code - 0x10000 : code} ?`;
});

// Letters of a font of symbols, by their codes in it.
export function escapeSymbols(text: string): string {
  return text.replace(/[\uf000-\uf0ff]|[^\uf000-\uf0ff]+/g, (part) => {
    const code = part.charCodeAt(0) - 0xf000;
    return part.length === 1 && code >= 0x20 && code <= 0xff ? `\\'${code.toString(16).padStart(2, '0')}` : escapeRtf(part);
  });
}
