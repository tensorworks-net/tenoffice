// Changes as bytes, for sending and storing. A change is plain data, but for the bytes of pictures; JSON would do for the
// rest, at some hundred bytes for a keystroke. Here a keystroke takes one or two: what a change shares with the one before
// by the same person is left out, names are written once, and numbers as the difference from the last of their kind.
import { equal } from '../../equal.ts';
import { opLength, type Change, type ChangeOp, type Version } from '../change.ts';
import type { Id, IdRange } from '../sequence.ts';

const FORMAT = 1;

export function encodeChanges(changes: readonly Change[]): Uint8Array {
  const out = new Writer();
  out.byte(FORMAT);
  for (let i = 0; i < changes.length; ) {
    const change = changes[i]!, person = out.person(change.client);
    let text = '';
    while (i < changes.length) {
      const letter = typedAfter(person.last, changes[i]!);
      if (letter === undefined) break;
      text += letter;
      person.last = changes[i++]!;
    }
    out.client(change.client, text ? 1 : 0);
    if (text) {
      out.text(text);
      continue;
    }
    out.change(change, person.last);
    person.last = change;
    i++;
  }
  return out.done();
}

export function decodeChanges(bytes: Uint8Array): Change[] {
  const from = new Reader(bytes), changes: Change[] = [];
  if (from.byte() !== FORMAT) throw new TypeError('These are not changes in a form that is known here');
  while (!from.isAtEnd) {
    const [client, isTyped] = from.client() ?? fail(), person = from.person(client);
    if (isTyped) for (const letter of from.text().split('')) changes.push((person.last = nextTyped(person.last, letter)));
    else changes.push((person.last = from.change(client, person.last)));
  }
  return changes;
}

// ---- typing ----

// A change that brings in one more letter behind the ones of the change before is only that letter.
function typedAfter(last: Change | undefined, change: Change): string | undefined {
  const op = change.ops[0], letter = op && 'write' in op ? op.write[0]?.insert : undefined;
  return last && typeof letter === 'string' && letter.length === 1 && canBeTypedAfter(last) && equal(change, nextTyped(last, letter))
    ? letter
    : undefined;
}

const canBeTypedAfter = ({ ops }: Change): boolean =>
  ops.length === 1 && 'write' in ops[0]! && ops[0].write.length === 1 && typeof ops[0].write[0]!.insert === 'string';

function nextTyped(last: Change | undefined, letter: string): Change {
  const op = last?.ops[0];
  if (!last || !op || !canBeTypedAfter(last) || !('write' in op)) throw new TypeError('There is nothing that this was typed after');
  const start = last.start + opLength(op);
  return {
    ...last, seq: last.seq + 1, start,
    ops: [{ ...op, after: [last.client, start - 1], write: [{ ...op.write[0]!, insert: letter }] }],
  };
}

// ---- operations ----

// The kinds by the property that only they have, and what each is made of. The order is part of the format.
const GAP = { object: 'name', after: 'id', before: 'id' } as const;
const KINDS: readonly (readonly [own: string, fields: Readonly<Record<string, keyof typeof FIELDS>>])[] = [
  ['write', { ...GAP, write: 'value' }],
  ['cells', { object: 'name', cells: 'cells' }],
  ['delete', { object: 'name', delete: 'ranges' }],
  ['key', { object: 'name', key: 'name', set: 'value' }],
  ['insert', { ...GAP, insert: 'value' }],
  ['add', { ...GAP, add: 'number' }],
  ['move', { ...GAP, move: 'ranges' }],
  ['format', { object: 'name', format: 'ids', props: 'value', paragraph: 'value' }],
  ['undo', { undo: 'number', off: 'value' }],
];

interface Field<T> {
  readonly write: (out: Writer, value: T) => void;
  readonly read: (from: Reader) => T;
}
const list = <T>({ write, read }: Field<T>): Field<readonly T[]> => ({
  write(out, items) {
    out.uint(items.length);
    for (const item of items) write(out, item);
  },
  read: (from) => Array.from({ length: from.count() }, () => read(from)),
});
const ID: Field<Id | null> = { write: (out, id) => out.id(id), read: (from) => from.id() };
const SOME_ID: Field<Id> = { write: (out, id) => out.id(id), read: (from) => from.id() ?? fail() };
const FIELDS = {
  name: { write: (out, value) => out.name(value), read: (from) => from.name() } satisfies Field<string>,
  number: { write: (out, value) => out.uint(value), read: (from) => from.uint() } satisfies Field<number>,
  value: { write: (out, value) => out.value(value), read: (from) => from.value() } satisfies Field<unknown>,
  id: ID,
  ids: list(SOME_ID),
  ranges: list<IdRange>({
    write(out, [client, counter, length]) {
      out.id([client, counter], length);
      out.uint(length);
    },
    read(from) {
      const [client, counter] = from.id() ?? fail(), length = from.uint();
      from.skipIds(client, length);
      return [client, counter, length];
    },
  }),
  cells: list<readonly [Id, Id, unknown]>({
    write(out, [row, column, parts]) {
      out.id(row);
      out.id(column);
      out.value(parts);
    },
    read: (from) => [from.id() ?? fail(), from.id() ?? fail(), from.value()],
  }),
};

const fail = (): never => {
  throw new TypeError('These changes are damaged');
};

// ---- bytes ----

// What both sides know of a person.
interface Person {
  last?: Change;
}

// Things that are written once and then called by number.
class Table<T> {
  readonly #numbers = new Map<T, number>();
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

const TAGS = { null: 0, false: 1, true: 2, integer: 3, negative: 4, number: 5, string: 6, bytes: 7, array: 8, object: 9, undefined: 10 };
const LONE_SURROGATE = /\p{Surrogate}/u;

class Writer {
  #bytes = new Uint8Array(1024);
  #view = new DataView(this.#bytes.buffer);
  #length = 0;
  readonly #encoder = new TextEncoder();
  readonly #names = new Table<string>();
  readonly #shapes = new Table<string>();
  readonly #clients = new Table<number>();
  readonly #people = new Map<number, Person>();
  readonly #counters = new Map<number, number>();

  done(): Uint8Array {
    return this.#bytes.slice(0, this.#length);
  }

  #room(count: number): void {
    if (this.#length + count <= this.#bytes.length) return;
    const larger = new Uint8Array(Math.max(this.#bytes.length * 2, this.#length + count));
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

  name(value: string): void {
    const isNew = !this.#names.has(value);
    this.uint(this.#names.number(value));
    if (isNew) this.text(value);
  }

  // Someone, and one bit more. 0 stands for no one.
  client(client: number, extra: 0 | 1): void {
    const isNew = !this.#clients.has(client);
    this.uint((this.#clients.number(client) + 1) * 2 + extra);
    if (isNew) this.uint(client);
  }

  person(client: number): Person {
    let person = this.#people.get(client);
    if (!person) this.#people.set(client, (person = {}));
    return person;
  }

  // The counter is written as how far it is from the last one of the same client. `length` is how many follow it.
  id(id: Id | null, length = 1): void {
    if (!id) return this.uint(0);
    const [client, counter] = id;
    this.client(client, 0);
    this.int(counter - (this.#counters.get(client) ?? 0));
    this.#counters.set(client, counter + length);
  }

  change({ seq, start, after, ops }: Change, last: Change | undefined): void {
    this.int(seq - (last ? last.seq + 1 : 1));
    this.int(start - (last ? endOf(last) : 1));
    const news = Object.entries(after).filter(([other, known]) => last?.after[Number(other)] !== known);
    this.uint(news.length);
    for (const [other, known] of news) {
      this.uint(Number(other));
      this.uint(known);
    }
    this.uint(ops.length);
    for (const op of ops) this.op(op);
  }

  op(op: ChangeOp): void {
    const fields = op as Readonly<Record<string, unknown>>, kind = KINDS.findIndex(([own]) => own in fields);
    this.byte(kind);
    for (const [key, type] of Object.entries(KINDS[kind]![1])) (FIELDS[type] as Field<unknown>).write(this, fields[key]);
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
        if (value instanceof Uint8Array) {
          this.byte(TAGS.bytes);
          return this.#raw(value);
        }
        if (Array.isArray(value)) {
          this.byte(TAGS.array);
          this.uint(value.length);
          for (const item of value) this.value(item);
          return;
        }
        return this.#object(value as Readonly<Record<string, unknown>>);
      default: throw new TypeError(`A ${typeof value} cannot be sent`);
    }
  }

  // Many objects have the same keys, so those are written once.
  #object(value: Readonly<Record<string, unknown>>): void {
    const keys = Object.keys(value), shape = JSON.stringify(keys), isNew = !this.#shapes.has(shape);
    this.byte(TAGS.object);
    this.uint(this.#shapes.number(shape));
    if (isNew) {
      this.uint(keys.length);
      for (const key of keys) this.name(key);
    }
    for (const key of keys) this.value(value[key]);
  }
}

const endOf = ({ start, ops }: Change): number => ops.reduce((sum, op) => sum + opLength(op), start);

class Reader {
  readonly #bytes: Uint8Array;
  readonly #view: DataView;
  #at = 0;
  readonly #decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  readonly #names: string[] = [];
  readonly #shapes: (readonly string[])[] = [];
  readonly #clients: number[] = [];
  readonly #people = new Map<number, Person>();
  readonly #counters = new Map<number, number>();

  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
    this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get isAtEnd(): boolean {
    return this.#at >= this.#bytes.length;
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
    const count = this.uint();
    return count <= this.#bytes.length - this.#at ? count : fail();
  }

  #raw(): Uint8Array {
    const length = this.count();
    return this.#bytes.subarray(this.#at, (this.#at += length));
  }

  text(): string {
    return this.byte()
      ? Array.from({ length: this.count() }, () => String.fromCharCode(this.uint())).join('')
      : this.#decoder.decode(this.#raw());
  }

  name(): string {
    const number = this.uint();
    if (number === this.#names.length) this.#names.push(this.text());
    return this.#names[number] ?? fail();
  }

  client(): readonly [client: number, extra: number] | undefined {
    const head = this.uint(), number = Math.floor(head / 2) - 1;
    if (number < 0) return undefined;
    if (number === this.#clients.length) this.#clients.push(this.uint());
    return [this.#clients[number] ?? fail(), head % 2];
  }

  person(client: number): Person {
    let person = this.#people.get(client);
    if (!person) this.#people.set(client, (person = {}));
    return person;
  }

  id(): Id | null {
    const [client] = this.client() ?? [];
    if (client === undefined) return null;
    const counter = (this.#counters.get(client) ?? 0) + this.int();
    this.#counters.set(client, counter + 1);
    return [client, counter];
  }

  // The rest of a range whose first element was just read.
  skipIds(client: number, length: number): void {
    this.#counters.set(client, this.#counters.get(client)! + length - 1);
  }

  change(client: number, last: Change | undefined): Change {
    const seq = (last ? last.seq + 1 : 1) + this.int(), start = (last ? endOf(last) : 1) + this.int();
    const news = Array.from({ length: this.count() }, () => [this.uint(), this.uint()] as const);
    const after: Version = last && !news.length ? last.after : { ...last?.after, ...Object.fromEntries(news) };
    return { client, seq, start, after, ops: Array.from({ length: this.count() }, () => this.op()) };
  }

  op(): ChangeOp {
    const [, fields] = KINDS[this.byte()] ?? fail(), op: Record<string, unknown> = {};
    for (const [key, type] of Object.entries(fields)) {
      const value = FIELDS[type].read(this);
      if (value !== undefined) op[key] = value;
    }
    return op as ChangeOp;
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
      case TAGS.bytes: return this.#raw().slice();
      case TAGS.array: return Array.from({ length: this.count() }, () => this.value());
      case TAGS.object: return this.#object();
      case TAGS.number: {
        if (this.#at + 8 > this.#bytes.length) fail();
        this.#at += 8;
        return this.#view.getFloat64(this.#at - 8);
      }
      default: return fail();
    }
  }

  #object(): object {
    const number = this.uint();
    if (number === this.#shapes.length) this.#shapes.push(Array.from({ length: this.count() }, () => this.name()));
    return Object.fromEntries((this.#shapes[number] ?? fail()).map((key) => [key, this.value()])); // which is safe for any key
  }
}
