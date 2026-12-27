// Numbers and text from bytes and to them, little-endian, as all of BIFF is. Reading past the end throws a RangeError:
// whoever goes through the records of a file catches it, and one that is damaged costs that record.

export class Reader {
  readonly data: Uint8Array;
  readonly view: DataView;
  readonly end: number;
  // Where one record ended and the next went on, for a record that was too long for one. Text that is cut in two there
  // starts again with a byte that says how it is written.
  readonly breaks: readonly number[];
  at: number;
  #passed = 0;                             // breaks

  constructor(data: Uint8Array, start = 0, end = data.length, breaks: readonly number[] = []) {
    this.data = data;
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    this.at = start;
    this.end = Math.min(end, data.length);
    this.breaks = breaks;
  }

  get left(): number { return this.end - this.at; }

  u8(): number { return this.view.getUint8(this.#pass(1)); }
  i8(): number { return this.view.getInt8(this.#pass(1)); }
  u16(): number { return this.view.getUint16(this.#pass(2), true); }
  i16(): number { return this.view.getInt16(this.#pass(2), true); }
  u32(): number { return this.view.getUint32(this.#pass(4), true); }
  i32(): number { return this.view.getInt32(this.#pass(4), true); }
  f32(): number { return this.view.getFloat32(this.#pass(4), true); }
  f64(): number { return this.view.getFloat64(this.#pass(8), true); }

  // The bytes themselves, not a copy.
  bytes(length: number): Uint8Array {
    const from = this.#pass(length);
    return this.data.subarray(from, from + length);
  }

  skip(length: number): this {
    this.#pass(length);
    return this;
  }

  // A reader for the next bytes, which this one passes over.
  sub(length: number): Reader {
    const from = this.#pass(length);
    return new Reader(this.data, from, from + length);
  }

  // Characters of two bytes, or of one: the lower half of the same.
  utf16(count: number): string { return text16(this.view, this.#pass(count * 2), count); }
  latin(count: number): string { return text8(this.data, this.#pass(count), count); }
  // All that is left, in two bytes each.
  text(): string { return this.utf16(this.left >> 1); }

  // Where the record that is being read ends, and one that goes on with it begins.
  get nextBreak(): number {
    while (this.#passed < this.breaks.length && this.breaks[this.#passed]! <= this.at) this.#passed++;
    return this.breaks[this.#passed] ?? this.end;
  }

  // Whether it stands at the start of such a one, with nothing of it read yet.
  get isAtBreak(): boolean { return this.nextBreak > this.at && this.breaks[this.#passed - 1] === this.at; }

  #pass(length: number): number {
    const from = this.at;
    if (!(length >= 0) || from + length > this.end) throw new RangeError('Past the end of a record');
    this.at = from + length;
    return from;
  }
}

const LONG = 64;                           // from here on, putting text together a character at a time is slower

function text8(data: Uint8Array, at: number, count: number): string {
  let text = '';
  if (count < LONG) for (let i = 0; i < count; i++) text += String.fromCharCode(data[at + i]!);
  else for (let i = 0; i < count; i += 8192) {
    text += String.fromCharCode.apply(null, data.subarray(at + i, at + Math.min(i + 8192, count)) as unknown as number[]);
  }
  return text;
}

function text16(view: DataView, at: number, count: number): string {
  if (count >= LONG) {
    // Excel can split a surrogate pair across records. TextDecoder would replace either half by U+FFFD.
    const first = view.getUint16(at, true), last = view.getUint16(at + count * 2 - 2, true);
    const left = (first & 0xfc00) === 0xdc00 ? String.fromCharCode(first) : '';
    const right = (last & 0xfc00) === 0xd800 ? String.fromCharCode(last) : '';
    const middle = new Uint8Array(view.buffer, view.byteOffset + at + left.length * 2, (count - left.length - right.length) * 2);
    return left + new TextDecoder('utf-16le', { ignoreBOM: true }).decode(middle) + right;
  }
  let text = '';
  for (let i = 0; i < count; i++) text += String.fromCharCode(view.getUint16(at + i * 2, true));
  return text;
}

export class Writer {
  #data: Uint8Array<ArrayBuffer>;
  #view: DataView;
  length = 0;

  constructor(room = 256) {
    this.#data = new Uint8Array(room);
    this.#view = new DataView(this.#data.buffer);
  }

  // `#grow` comes first in all of these: it may put another array in place of the one that is there.
  u8(value: number): this { const at = this.#grow(1); this.#view.setUint8(at, value); return this; }
  u16(value: number): this { const at = this.#grow(2); this.#view.setUint16(at, value, true); return this; }
  u32(value: number): this { const at = this.#grow(4); this.#view.setUint32(at, value, true); return this; }
  f64(value: number): this { const at = this.#grow(8); this.#view.setFloat64(at, value, true); return this; }
  zeros(count: number): this { const at = this.#grow(count); this.#data.fill(0, at, this.length); return this; }
  bytes(data: Uint8Array | readonly number[]): this { const at = this.#grow(data.length); this.#data.set(data, at); return this; }

  utf16(text: string): this {
    const at = this.#grow(text.length * 2);
    for (let i = 0; i < text.length; i++) this.#view.setUint16(at + i * 2, text.charCodeAt(i), true);
    return this;
  }

  latin(text: string): this {
    const at = this.#grow(text.length);
    for (let i = 0; i < text.length; i++) this.#data[at + i] = text.charCodeAt(i);
    return this;
  }

  // Puts right what could not be known when it was written.
  setU16(at: number, value: number): void { this.#view.setUint16(at, value, true); }
  setU32(at: number, value: number): void { this.#view.setUint32(at, value, true); }

  // What has been written so far. Good until more is.
  get done(): Uint8Array<ArrayBuffer> { return this.#data.subarray(0, this.length); }
  copy(): Uint8Array<ArrayBuffer> { return this.#data.slice(0, this.length); }

  #grow(length: number): number {
    const at = this.length;
    this.length += length;
    if (this.length > this.#data.length) {
      const larger = new Uint8Array(Math.max(this.length, this.#data.length * 2));
      larger.set(this.#data);
      this.#data = larger;
      this.#view = new DataView(larger.buffer);
    }
    return at;
  }
}

export const bytesOf = (write: (writer: Writer) => void): Uint8Array<ArrayBuffer> => {
  const writer = new Writer(64);
  write(writer);
  return writer.copy();
};
