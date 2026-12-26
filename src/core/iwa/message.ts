// Protocol Buffers, the way Apple's files are written: a message is a list of fields, each with a number and not a name, and what the
// numbers mean is only known to who wrote the file. So a message is read when somebody asks for one of its fields, and by what they
// ask for it as. A field that is not there, or is something else, is undefined.
const VARINT = 0, FIXED64 = 1, BYTES = 2, FIXED32 = 5;
const text = new TextDecoder();

export class Message {
  readonly #data: Uint8Array;
  readonly #view: DataView;
  #fields: Map<number, number[]> | undefined; // by number: where each begins, three numbers for each: kind, start, end

  constructor(data: Uint8Array) {
    this.#data = data;
    this.#view = new DataView(data.buffer, data.byteOffset, data.length);
  }

  // What is damaged ends the message: what was before it still counts.
  #index(): Map<number, number[]> {
    if (this.#fields) return this.#fields;
    const fields = new Map<number, number[]>(), data = this.#data;
    for (let at = 0; at < data.length;) {
      const [key, from] = varint(data, at), kind = key & 7, field = Math.floor(key / 8);
      let start = from, end = from;
      if (kind === VARINT) end = varint(data, from)[1];
      else if (kind === FIXED64) end = from + 8;
      else if (kind === FIXED32) end = from + 4;
      else if (kind === BYTES) { const [length, begin] = varint(data, from); [start, end] = [begin, begin + length]; }
      else break;
      if (!field || end > data.length) break;
      const list = fields.get(field);
      if (list) list.push(kind, start, end); else fields.set(field, [kind, start, end]);
      at = end;
    }
    return (this.#fields = fields);
  }

  #last(field: number, ...kinds: readonly number[]): readonly [kind: number, start: number, end: number] | undefined {
    const list = this.#index().get(field);
    if (!list) return undefined;
    const [kind, start, end] = list.slice(-3) as [number, number, number];
    return kinds.includes(kind) ? [kind, start, end] : undefined;
  }

  // The numbers of the fields there are.
  get fields(): Iterable<number> { return this.#index().keys(); }
  has(field: number): boolean { return this.#index().has(field); }

  // A whole number that is not negative, as nearly all are.
  number(field: number): number | undefined {
    const found = this.#last(field, VARINT);
    return found && varint(this.#data, found[1])[0];
  }
  // One that is written so that small negative ones are short (`sint32`).
  signed(field: number): number | undefined {
    const value = this.number(field);
    return value === undefined ? undefined : value % 2 ? -(value + 1) / 2 : value / 2;
  }
  // One that may be negative and is written in ten bytes then (`int32`, `int64`).
  integer(field: number): number | undefined {
    const value = this.wide(field);
    return typeof value === 'bigint' ? Number(BigInt.asIntN(64, value)) : value;
  }
  // One that is only to be the same as another one, with all of its digits: halves of long ids.
  wide(field: number): number | bigint | undefined {
    const found = this.#last(field, VARINT);
    if (!found) return undefined;
    if (found[2] - found[1] < 8) return varint(this.#data, found[1])[0];
    let value = 0n;
    for (let at = found[2] - 1; at >= found[1]; at--) value = value << 7n | BigInt(this.#data[at]! & 0x7f);
    return value;
  }
  flag(field: number): boolean | undefined { const value = this.number(field); return value === undefined ? undefined : value !== 0; }
  // A fraction, in four bytes or eight.
  float(field: number): number | undefined {
    const found = this.#last(field, FIXED32, FIXED64);
    return found && (found[0] === FIXED32 ? this.#view.getFloat32(found[1], true) : this.#view.getFloat64(found[1], true));
  }
  // Four or eight bytes as a whole number.
  fixed(field: number): number | undefined {
    const found = this.#last(field, FIXED32, FIXED64);
    return found && (found[0] === FIXED32 ? this.#view.getUint32(found[1], true) : this.#view.getUint32(found[1], true) + this.#view.getUint32(found[1] + 4, true) * 2 ** 32);
  }
  bytes(field: number): Uint8Array | undefined { const found = this.#last(field, BYTES); return found && this.#data.subarray(found[1], found[2]); }
  text(field: number): string | undefined { const found = this.bytes(field); return found && text.decode(found); }
  message(field: number): Message | undefined { const found = this.bytes(field); return found && new Message(found); }

  *#all(field: number): Generator<Uint8Array> {
    const list = this.#index().get(field) ?? [];
    for (let i = 0; i < list.length; i += 3) if (list[i] === BYTES) yield this.#data.subarray(list[i + 1]!, list[i + 2]!);
  }
  messages(field: number): Message[] { return Array.from(this.#all(field), (data) => new Message(data)); }
  texts(field: number): string[] { return Array.from(this.#all(field), (data) => text.decode(data)); }
  // Several numbers, each a field of its own or all in one.
  numbers(field: number): number[] {
    const list = this.#index().get(field) ?? [], result: number[] = [];
    for (let i = 0; i < list.length; i += 3) {
      const [kind, start, end] = [list[i]!, list[i + 1]!, list[i + 2]!];
      if (kind === VARINT) result.push(varint(this.#data, start)[0]);
      else if (kind === BYTES) for (let at = start; at < end;) { const [value, next] = varint(this.#data, at); result.push(value); at = next; }
    }
    return result;
  }

  // The object that is meant: references are messages with a number in them.
  reference(field: number): number | undefined { return this.message(field)?.number(1); }
  references(field: number): number[] { return this.messages(field).flatMap((each) => each.number(1) ?? []); }

  // For tools that look at files: every field, as what it is written as.
  *raw(): Generator<{ readonly field: number; readonly kind: number; readonly data: Uint8Array }> {
    for (const [field, list] of this.#index()) for (let i = 0; i < list.length; i += 3) yield { field, kind: list[i]!, data: this.#data.subarray(list[i + 1]!, list[i + 2]!) };
  }
}

// Seven bits in each byte, the lowest first. Beyond 2^53 the last digits are lost, which only matters to what is not read here. One that
// is cut off or does not end goes on forever: `next` is behind everything.
export function varint(data: Uint8Array, at: number): readonly [value: number, next: number] {
  let value = 0, factor = 1;
  for (let i = 0; i < 10; i++) {
    const byte = data[at++];
    if (byte === undefined) break;
    value += (byte & 0x7f) * factor;
    if (byte < 0x80) return [value, at];
    factor *= 128;
  }
  return [0, Infinity];
}
