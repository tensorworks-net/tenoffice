// RTF cut into its tokens: braces, control words, text. It goes over the bytes once and keeps nothing, so it does not
// care how large a file is or how deep its groups are. What the tokens mean is for others to say.

export const END = 0, OPEN = 1, CLOSE = 2, WORD = 3, SYMBOL = 4, TEXT = 5, HEX = 6;

const BACKSLASH = 0x5c, LEFT = 0x7b, RIGHT = 0x7d, CR = 13, LF = 10, SPACE = 32, MINUS = 45, QUOTE = 39;
const LONGEST_NAME = 40;                   // the specification says 32
const MOST = 0xffffffff;                  // of a parameter: they have 32 bits, and some programs count without a sign

export class Scanner {
  readonly data: Uint8Array;
  at = 0;
  name = '';                               // of a WORD
  value: number | undefined;               // its parameter; of a SYMBOL the character, of HEX the byte
  start = 0;                               // where the token begins; a TEXT goes up to `at`, line ends in it do not count
  twoByte = false;                         // text is in an encoding in which a brace may be the second half of a character

  constructor(data: Uint8Array) {
    this.data = data;
  }

  next(): number {
    const { data } = this, { length } = data;
    let at = this.at;
    while (at < length && (data[at] === CR || data[at] === LF)) at++;
    this.start = at;
    if (at >= length) { this.at = at; return END; }
    const byte = data[at]!;
    if (byte === LEFT) { this.at = at + 1; return OPEN; }
    if (byte === RIGHT) { this.at = at + 1; return CLOSE; }
    if (byte === BACKSLASH) return this.#control(at + 1);
    for (; at < length; at++) {
      const next = data[at]!;
      if (next === BACKSLASH || next === LEFT || next === RIGHT || next === CR || next === LF) break;
      if (next > 0x80 && this.twoByte) at++;
    }
    this.at = Math.min(at, length);
    return TEXT;
  }

  #control(from: number): number {
    const { data } = this;
    let at = from, hash = 0;
    for (let byte = data[at]!; (byte | 32) >= 97 && (byte | 32) <= 122 && at - from < LONGEST_NAME; byte = data[++at]!) hash = (hash * 31 + byte) | 0;
    if (at === from) return this.#symbol(at);
    this.name = nameOf(data, from, at, hash);
    let value: number | undefined;
    const negative = data[at] === MINUS;
    if (negative ? isDigit(data[at + 1]) : isDigit(data[at])) {
      if (negative) at++;
      value = 0;
      for (; isDigit(data[at]); at++) value = value * 10 + data[at]! - 48;
      value = Math.min(value, MOST);
      if (negative) value = -value;
    }
    this.value = value;
    if (data[at] === SPACE) at++;
    this.at = at;
    return WORD;
  }

  #symbol(at: number): number {
    const byte = this.data[at];
    this.at = Math.min(at + 1, this.data.length);
    if (byte === QUOTE) {
      const high = hexDigit(this.data[at + 1]), low = hexDigit(this.data[at + 2]);
      if (high < 0) return this.next();
      this.at = low < 0 ? at + 2 : at + 3;
      this.value = low < 0 ? high : high * 16 + low;
      return HEX;
    }
    this.value = byte ?? 0;
    return SYMBOL;
  }

  // The bytes after \binN.
  binary(length: number): Uint8Array {
    const from = this.at;
    this.at = Math.min(this.data.length, from + Math.max(0, length));
    return this.data.subarray(from, this.at);
  }

  // Goes to the brace that closes the group one is in, so that CLOSE comes next.
  skipGroup(): void {
    const { data } = this, { length } = data;
    let depth = 0, at = this.at;
    for (; at < length; at++) {
      const byte = data[at]!;
      if (byte === LEFT) depth++;
      else if (byte === RIGHT) { if (depth-- === 0) break; }
      else if (byte === BACKSLASH) {
        at++;
        if (data[at] === 0x62 && data[at + 1] === 0x69 && data[at + 2] === 0x6e) { // \bin
          this.at = at - 1;
          if (this.next() === WORD && this.name === 'bin') this.binary(this.value ?? 0);
          at = this.at - 1;
        }
      }
    }
    this.at = at;
  }

  // Bytes written as hexadecimal digits, as far as they go: added to what there is.
  readHex(into: ByteBuffer): void {
    const { data } = this, { length } = data;
    into.reserve(into.length + ((length - this.start) >> 1) > 1 << 16 ? 1 << 16 : 256);
    let at = this.start, high = -1;
    for (; at < length; at++) {
      const digit = hexDigit(data[at]);
      if (digit < 0) {
        if (data[at]! <= SPACE) continue;
        break;
      }
      if (high < 0) high = digit;
      else { into.push(high * 16 + digit); high = -1; }
    }
    this.at = Math.max(at, this.at);
  }
}

const isDigit = (byte: number | undefined): boolean => byte !== undefined && byte >= 48 && byte <= 57;
const hexDigit = (byte: number | undefined): number => (byte === undefined ? -1 : byte >= 48 && byte <= 57 ? byte - 48 : (byte | 32) >= 97 && (byte | 32) <= 102 ? (byte | 32) - 87 : -1);

// The same string for the same name every time, without making it again.
const names = new Map<number, string>();
const MOST_NAMES = 5000;

function nameOf(data: Uint8Array, from: number, to: number, hash: number): string {
  const known = names.get(hash);
  if (known !== undefined && known.length === to - from) {
    let i = 0;
    while (i < known.length && known.charCodeAt(i) === data[from + i]) i++;
    if (i === known.length) return known;
  }
  const name = String.fromCharCode(...data.subarray(from, to));
  if (names.size < MOST_NAMES) names.set(hash, name);
  return name;
}

// Bytes that come one after the other.
export class ByteBuffer {
  #bytes = new Uint8Array(256);
  length = 0;

  reserve(more: number): void {
    if (this.length + more <= this.#bytes.length) return;
    const larger = new Uint8Array(Math.max(this.#bytes.length * 2, this.length + more));
    larger.set(this.#bytes.subarray(0, this.length));
    this.#bytes = larger;
  }
  push(byte: number): void {
    if (this.length === this.#bytes.length) this.reserve(1);
    this.#bytes[this.length++] = byte;
  }
  append(bytes: Uint8Array): void {
    this.reserve(bytes.length);
    this.#bytes.set(bytes, this.length);
    this.length += bytes.length;
  }
  // What is in it, which it then has no more.
  take(): Uint8Array<ArrayBuffer> {
    const bytes = this.#bytes.slice(0, this.length);
    this.length = 0;
    return bytes;
  }
}
