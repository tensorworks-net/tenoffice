// Reads numbers from bytes, one after another. Reading past the end throws a RangeError, so that code which reads a
// damaged picture needs no checks of its own: whoever goes through its records catches the error and goes on.
export class Reader {
  at: number;
  littleEndian: boolean;
  readonly data: Uint8Array;
  readonly start: number;
  readonly end: number;
  readonly #view: DataView;

  constructor(data: Uint8Array, start = 0, end = data.length, littleEndian = true) {
    this.data = data;
    this.start = this.at = start;
    this.end = Math.max(start, Math.min(end, data.length));
    this.littleEndian = littleEndian;
    this.#view = new DataView(data.buffer, data.byteOffset, this.end);
  }

  get left(): number { return this.end - this.at; }

  u8(): number { return this.#view.getUint8(this.#advance(1)); }
  i8(): number { return this.#view.getInt8(this.#advance(1)); }
  u16(): number { return this.#view.getUint16(this.#advance(2), this.littleEndian); }
  i16(): number { return this.#view.getInt16(this.#advance(2), this.littleEndian); }
  u32(): number { return this.#view.getUint32(this.#advance(4), this.littleEndian); }
  i32(): number { return this.#view.getInt32(this.#advance(4), this.littleEndian); }

  // Numbers that are not finite would spread through everything computed from them.
  f32(): number {
    const value = this.#view.getFloat32(this.#advance(4), this.littleEndian);
    if (!Number.isFinite(value)) throw new RangeError('Not a number');
    return value;
  }

  // The bytes themselves, not a copy.
  bytes(length: number): Uint8Array {
    const from = this.#advance(length);
    return this.data.subarray(from, from + length);
  }

  skip(length: number): this {
    this.#advance(length);
    return this;
  }

  // To an offset from where this reader started.
  seek(offset: number): this {
    this.at = this.start;
    return this.skip(offset);
  }

  // A reader for the next bytes, which this one passes over.
  sub(length: number): Reader {
    const from = this.#advance(length);
    return new Reader(this.data, from, from + length, this.littleEndian);
  }

  // As many values as announced. A count the data has no room for is an error before it is a loop.
  list<T>(count: number, size: number, read: (reader: this) => T): T[] {
    if (count * size > this.left) throw new RangeError('More announced than there is');
    return Array.from({ length: count }, () => read(this));
  }

  #advance(length: number): number {
    const from = this.at;
    if (!(length >= 0) || from + length > this.end) throw new RangeError('Past the end of the data');
    this.at = from + length;
    return from;
  }
}
