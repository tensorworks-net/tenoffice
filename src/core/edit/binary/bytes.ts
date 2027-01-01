// Plain data as bytes, in few of them: names and texts are written once and then called by number, and so are the keys of
// objects, for many have the same. Numbers take as many bytes as they need.
import { entryOf, isPlainObject, setEntry } from '../../entries.ts';

export const fail = (): never => {
  throw new TypeError('This is damaged, or too much');
};

// Things that are written once and then called by number.
export class Table<T> {
  readonly #numbers: Map<T, number>;

  constructor(known: readonly T[] = []) {
    this.#numbers = new Map(known.map((item, i) => [item, i]));
  }

  // The number of something, or of the next one if it is new.
  number(item: T): number {
    const known = this.#numbers.get(item);
    if (known === undefined) this.#numbers.set(item, this.#numbers.size);
    return known ?? this.#numbers.size - 1;
  }
  has(item: T): boolean {
    return this.#numbers.has(item);
  }
}

// Nearly every change has these, so they need not be written. The order is part of the format.
const NAMES = ['insert', 'props', 'paragraph'], OBJECTS = [['insert'], ['insert', 'props'], ['insert', 'props', 'paragraph']];

const TAGS = { null: 0, false: 1, true: 2, integer: 3, negative: 4, number: 5, string: 6, bytes: 7, array: 8, object: 9, undefined: 10, again: 11 };
const LONE_SURROGATE = /\p{Surrogate}/u;

export class Writer {
  // What was written already, if something that is there twice is to be written once. In a document that is much: the format of
  // a thousand cells, or a look that a thousand words have.
  readonly #written: Table<object> | undefined;
  readonly #limit: number;
  #bytes: Uint8Array<ArrayBuffer>;
  #view: DataView;
  #length = 0;
  readonly #encoder = new TextEncoder();
  readonly #names = new Table(NAMES);
  readonly #shapes = new Table(OBJECTS.map((keys) => JSON.stringify(keys)));

  constructor(isShared = false, limit = Infinity) {
    if (isShared) this.#written = new Table();
    this.#limit = limit;
    this.#bytes = new Uint8Array(Math.min(limit, 1024));
    this.#view = new DataView(this.#bytes.buffer);
  }

  done(): Uint8Array {
    return this.#bytes.slice(0, this.#length);
  }

  #room(count: number): void {
    const need = this.#length + count;
    if (need <= this.#bytes.length) return;
    if (need > this.#limit) throw new RangeError('The document is too large to keep');
    const larger = new Uint8Array(Math.min(this.#limit, Math.max(this.#bytes.length * 2, need)));
    larger.set(this.#bytes);
    this.#bytes = larger;
    this.#view = new DataView(larger.buffer);
  }

  byte(value: number): void {
    this.#room(1);
    this.#bytes[this.#length++] = value;
  }

  uint(value: number): void {
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${value} is not a number that changes can have here`);
    for (; value > 127; value = Math.floor(value / 128)) this.byte((value % 128) + 128);
    this.byte(value);
  }

  int(value: number): void {
    this.uint(value < 0 ? -2 * value - 1 : 2 * value);
  }

  #raw(bytes: Uint8Array): void {
    this.uint(bytes.length);
    this.#room(bytes.length);
    this.#bytes.set(bytes, this.#length);
    this.#length += bytes.length;
  }

  // UTF-8 cannot say half a character, which there may be when someone deletes the other half.
  text(value: string): void {
    const isBroken = LONE_SURROGATE.test(value);
    this.byte(isBroken ? 1 : 0);
    if (!isBroken) return this.#raw(this.#encoder.encode(value));
    this.uint(value.length);
    for (let i = 0; i < value.length; i++) this.uint(value.charCodeAt(i));
  }

  letters(value: string): void {
    this.#raw(this.#encoder.encode(value));
  }

  name(value: string): void {
    const isNew = !this.#names.has(value);
    this.uint(this.#names.number(value));
    if (isNew) this.text(value);
  }

  value(value: unknown): void {
    if (value === null) return this.byte(TAGS.null);
    switch (typeof value) {
      case 'undefined': return this.byte(TAGS.undefined);
      case 'boolean': return this.byte(value ? TAGS.true : TAGS.false);
      case 'string':
        this.byte(TAGS.string);
        return this.name(value);
      case 'number':
        if (Number.isSafeInteger(value) && !Object.is(value, -0)) {
          this.byte(value < 0 ? TAGS.negative : TAGS.integer);
          return this.uint(Math.abs(value));
        }
        this.byte(TAGS.number);
        this.#room(8);
        this.#view.setFloat64(this.#length, value);
        this.#length += 8;
        return;
      case 'object':
        if (this.#written?.has(value)) {
          this.byte(TAGS.again);
          return this.uint(this.#written.number(value));
        }
        if (value instanceof Uint8Array) {
          this.byte(TAGS.bytes);
          this.#raw(value);
        } else if (Array.isArray(value)) {
          this.byte(TAGS.array);
          this.uint(value.length);
          for (const item of value) this.value(item);
        } else this.#object(value as Readonly<Record<string, unknown>>);
        this.#written?.number(value);
        return;
      default: throw new TypeError(`A ${typeof value} cannot be sent`);
    }
  }

  // Many objects have the same keys, so those are written once.
  #object(value: Readonly<Record<string, unknown>>): void {
    if (!isPlainObject(value)) throw new TypeError('This is not plain data'); // and would come back as something else
    const keys = Object.keys(value), shape = JSON.stringify(keys), isNew = !this.#shapes.has(shape);
    this.byte(TAGS.object);
    this.uint(this.#shapes.number(shape));
    if (isNew) {
      this.uint(keys.length);
      for (const key of keys) this.name(key);
    }
    for (const key of keys) this.value(entryOf(value, key));
  }
}

export class Reader {
  readonly #read: object[] | undefined;
  #left = Infinity;
  readonly #bytes: Uint8Array;
  readonly #view: DataView;
  #at = 0;
  readonly #decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  readonly #names = [...NAMES];
  readonly #shapes: (readonly string[])[] = [...OBJECTS];

  // What is shared can be in itself over and over, so that is only for what comes from somebody one trusts.
  constructor(bytes: Uint8Array, { isShared = false }: { readonly isShared?: boolean } = {}) {
    this.#bytes = bytes;
    if (isShared) this.#read = [];
    this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get isAtEnd(): boolean {
    return this.#at >= this.#bytes.length;
  }

  // How many things there may be in what is read from here on. A byte can stand for something that takes a hundred of them in memory.
  allow(most: number): void {
    this.#left = most;
  }

  #use(count: number): void {
    if ((this.#left -= count) < 0) throw new RangeError('It is more than a change may be');
  }

  byte(): number {
    return this.#bytes[this.#at++] ?? fail();
  }

  uint(): number {
    let value = 0;
    for (let scale = 1; ; scale *= 128) {
      const byte = this.byte();
      value += (byte % 128) * scale;
      if (!Number.isSafeInteger(value)) fail();
      if (byte < 128) return value;
    }
  }

  int(): number {
    const value = this.uint();
    return value % 2 ? -(value + 1) / 2 : value / 2;
  }

  // Of things that take at least a byte each.
  count(): number {
    const count = this.#length();
    this.#use(count);
    return count;
  }

  #length(): number {
    const length = this.uint();
    return length <= this.#bytes.length - this.#at ? length : fail();
  }

  #raw(): Uint8Array {
    const length = this.#length();
    return this.#bytes.subarray(this.#at, (this.#at += length));
  }

  text(): string {
    return this.byte()
      ? Array.from({ length: this.count() }, () => String.fromCharCode(this.uint())).join('')
      : this.#decoder.decode(this.#raw());
  }

  letters(): string {
    return this.#decoder.decode(this.#raw());
  }

  name(): string {
    const number = this.uint();
    if (number === this.#names.length) this.#names.push(this.text());
    return this.#names[number] ?? fail();
  }

  value(): unknown {
    const tag = this.byte();
    switch (tag) {
      case TAGS.null: return null;
      case TAGS.undefined: return undefined;
      case TAGS.false: return false;
      case TAGS.true: return true;
      case TAGS.integer: return this.uint();
      case TAGS.negative: return -this.uint();
      case TAGS.string: return this.name();
      case TAGS.bytes: return this.#seen(this.#raw().slice());
      case TAGS.array: {
        // A workbook can have millions of cell values in these lists.
        const items = new Array<unknown>(this.count());
        for (let i = 0; i < items.length; i++) items[i] = this.value();
        return this.#seen(items);
      }
      case TAGS.object: return this.#seen(this.#object());
      case TAGS.again: return this.#read?.[this.uint()] ?? fail();
      case TAGS.number: {
        if (this.#at + 8 > this.#bytes.length) fail();
        this.#at += 8;
        return this.#view.getFloat64(this.#at - 8);
      }
      default: return fail();
    }
  }

  #seen(value: object): object {
    this.#read?.push(value);
    return value;
  }

  #object(): object {
    const number = this.uint();
    if (number === this.#shapes.length) this.#shapes.push(Array.from({ length: this.count() }, () => this.name()));
    const keys = this.#shapes[number] ?? fail();
    this.#use(keys.length + 1);
    // Drawings have many records of the same shape. Fill them directly
    // without making a pair and a second array for every property.
    const record: Record<string, unknown> = {};
    for (const key of keys) setEntry(record, key, this.value());
    return record;
  }
}
