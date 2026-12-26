// The bits of a JPEG XR picture, one way or the other. Reading and writing go through the same syntax: whoever says what comes next
// also says what it should be, which a writer writes down and a reader pays no attention to. Both give what is there.
export interface Coder {
  readonly writes: boolean;
  bits(count: number, value: number): number;
  symbol(code: Code, value: number): number;
}

// Words of different lengths, at most 8 bits, for the numbers from 0 on.
export interface Code {
  readonly bits: Uint8Array;
  readonly lengths: Uint8Array;
  readonly found: Uint8Array;              // by the next 8 bits: the number and, in the lower half, the length of its word
}

export function code(text: string): Code {
  const words = text.split(' '), bits = Uint8Array.from(words, (word) => parseInt(word, 2)), lengths = Uint8Array.from(words, (word) => word.length);
  const found = new Uint8Array(256);
  words.forEach(({ length }, value) => found.fill((value << 4) | length, bits[value]! << (8 - length), (bits[value]! + 1) << (8 - length)));
  return { bits, lengths, found };
}

const FAR = 64;                            // bytes after the end that may be read as nothing, before it is an error

export class BitReader implements Coder {
  readonly writes = false;
  readonly #data: Uint8Array;
  #at: number;
  #held = 0;                               // the last `#count` bits of it are the next ones
  #count = 0;

  constructor(data: Uint8Array, at: number) {
    this.#data = data;
    this.#at = at;
  }

  // Bytes of which nothing was looked at yet begin here, if reading stopped between two bytes.
  get at(): number { return this.#at - (this.#count >> 3); }

  bits(count: number): number {
    if (count > 24) return this.bits(count - 24) * 2 ** 24 + this.bits(24);
    if (count > this.#count) this.#fill();
    this.#count -= count;
    return (this.#held >>> this.#count) & ((1 << count) - 1);
  }

  symbol({ found }: Code): number {
    if (this.#count < 8) this.#fill();
    const entry = found[(this.#held >>> (this.#count - 8)) & 255]!;
    this.#count -= entry & 15;
    return entry >> 4;
  }

  align(): this {
    this.#count &= ~7;
    return this;
  }

  #fill(): void {
    if (this.#at > this.#data.length + FAR) throw new RangeError('The picture ends too early');
    for (; this.#count <= 24; this.#count += 8) this.#held = (this.#held << 8) | (this.#data[this.#at++] ?? 0);
  }
}

export class BitWriter implements Coder {
  readonly writes = true;
  #data = new Uint8Array(1 << 16);
  #length = 0;
  #held = 0;
  #count = 0;

  bits(count: number, value: number): number {
    if (count > 16) {
      this.bits(count - 16, value >>> 16);
      this.bits(16, value & 0xffff);
      return value;
    }
    this.#held = (this.#held << count) | (value & ((1 << count) - 1));
    for (this.#count += count; this.#count >= 8;) this.#put(this.#held >>> (this.#count -= 8));
    return value;
  }

  symbol({ bits, lengths }: Code, value: number): number {
    this.bits(lengths[value]!, bits[value]!);
    return value;
  }

  align(): this {
    if (this.#count) this.bits(8 - this.#count, 0);
    return this;
  }

  // Everything so far.
  done(): Uint8Array {
    return this.align().#data.slice(0, this.#length);
  }

  #put(byte: number): void {
    if (this.#length === this.#data.length) {
      const more = new Uint8Array(2 * this.#length);
      more.set(this.#data);
      this.#data = more;
    }
    this.#data[this.#length++] = byte;
  }
}
