// Collects numbers as bytes, little endian: the counterpart of core/image/reader.ts.
export class Bytes {
  #data = new Uint8Array(32);
  #length = 0;

  get length(): number { return this.#length; }

  u8(...values: readonly number[]): this { return this.#put(values, 1); }
  u16(...values: readonly number[]): this { return this.#put(values, 2); }
  u32(...values: readonly number[]): this { return this.#put(values, 4); }

  bytes(data: ArrayLike<number>): this {
    const at = this.#grow(data.length);
    this.#data.set(data, at);
    return this;
  }
  zeros(count: number): this {
    this.#grow(count);
    return this;
  }
  // UTF-16, without a length or an end.
  text(text: string): this {
    const at = this.#grow(text.length * 2);
    for (let i = 0; i < text.length; i++) this.#set(at + i * 2, text.charCodeAt(i), 2);
    return this;
  }
  // Zeros up to a multiple of `size`.
  align(size: number): this { return this.zeros((size - (this.#length % size)) % size); }

  // Overwrites what is there already.
  setU16(at: number, value: number): this { return this.#set(at, value, 2); }
  setU32(at: number, value: number): this { return this.#set(at, value, 4); }

  // All of it so far, as a copy.
  take(): Uint8Array<ArrayBuffer> { return this.#data.slice(0, this.#length); }

  #put(values: readonly number[], size: number): this {
    let at = this.#grow(values.length * size);
    for (const value of values) {
      this.#set(at, value, size);
      at += size;
    }
    return this;
  }
  #set(at: number, value: number, size: number): this {
    for (let i = 0; i < size; i++) this.#data[at + i] = value >>> (i * 8);
    return this;
  }
  #grow(count: number): number {
    const from = this.#length;
    this.#length += count;
    if (this.#length > this.#data.length) {
      const larger = new Uint8Array(Math.max(this.#length, this.#data.length * 2));
      larger.set(this.#data.subarray(0, from));
      this.#data = larger;
    }
    return from;
  }
}
