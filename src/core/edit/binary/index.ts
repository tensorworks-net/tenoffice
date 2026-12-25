// Changes as bytes, for sending and storing. A change is plain data, but for the bytes of pictures; JSON would do for the
// rest, at some hundred bytes for a keystroke. Here a keystroke takes one or two: what a change shares with the one before
// by the same person is left out, names are written once, and numbers as the difference from the last of their kind.
import { entryOf, setEntry } from '../../entries.ts';
import { equal } from '../../equal.ts';
import { isEmpty } from '../../text/text.ts';
import { opLength, type Change, type ChangeOp, type Version } from '../change.ts';
import type { Id, IdRange } from '../sequence.ts';

const FORMAT = 2;

export function encodeChanges(changes: Iterable<Change>): Uint8Array {
  const out = new Writer(), all = [...changes];
  out.byte(FORMAT);
  for (let i = 0; i < all.length; ) {
    const change = all[i]!, person = out.person(change.client);
    let text = typedAfter(person.last, change) ?? '';
    out.client(change.client, text ? 1 : 0);
    if (!text) out.place(change, person);
    out.beginning(change, person);
    person.last = change;
    i++;
    if (!text) {
      out.ops(change.ops);
      continue;
    }
    // Whatever goes on from there without a pause is no more than its letters.
    for (; i < all.length; i++) {
      const letter = typedAfter(person.last, all[i]!);
      if (letter === undefined || !isEmpty(all[i]!.after) || all[i]!.time !== person.last.time + 1) break;
      text += letter;
      person.last = all[i]!;
    }
    out.letters(text);
  }
  return out.done();
}

export function decodeChanges(bytes: Uint8Array): Change[] {
  const from = new Reader(bytes), changes: Change[] = [];
  if (from.byte() !== FORMAT) throw new TypeError('These are not changes in a form that is known here');
  while (!from.isAtEnd) {
    const [client, isTyped] = from.client() ?? fail(), person = from.person(client), place = isTyped ? nextPlace(person.last) : from.place(person);
    const beginning = { client, ...place, ...from.beginning(person) };
    if (!isTyped) changes.push((person.last = { ...beginning, ops: from.ops() }));
    else {
      let next = beginning;
      for (const letter of from.letters()) {
        const typed = nextTyped(person.last, letter, next);
        changes.push((person.last = typed));
        next = { client, ...nextPlace(typed), time: typed.time + 1, after: NOTHING_NEW };
      }
    }
  }
  return changes;
}

type Beginning = Omit<Change, 'ops'>;
// The change after another one, or the first.
const nextPlace = (last: Change | undefined): Pick<Change, 'seq' | 'start'> => ({ seq: last ? last.seq + 1 : 1, start: last ? endOf(last) : 1 });
const NOTHING_NEW: Version = Object.freeze({});

// ---- typing ----

// A change that brings in one more letter behind the one of the change before is only that letter, and what of others has
// come in between, if anything has. Half a letter is none: it would be taken for a part of the next.
function typedAfter(last: Change | undefined, change: Change): string | undefined {
  const op = change.ops[0], letter = op && 'write' in op ? op.write[0]?.insert : undefined;
  if (!last || typeof letter !== 'string' || !isOneLetter(letter) || !canBeTypedAfter(last)) return undefined;
  if (last.seq + 1 !== change.seq || endOf(last) !== change.start) return undefined;
  return equal(change.ops, nextTyped(last, letter, change).ops) ? letter : undefined;
}
const isOneLetter = (text: string): boolean => /^\P{Surrogate}$/u.test(text);

const canBeTypedAfter = ({ ops }: Change): boolean =>
  ops.length === 1 && 'write' in ops[0]! && ops[0].write.length === 1 && typeof ops[0].write[0]!.insert === 'string';

function nextTyped(last: Change | undefined, letter: string, { client, seq, start, time, after }: Beginning): Change {
  const op = last?.ops[0];
  if (!last || !op || !canBeTypedAfter(last) || !('write' in op)) throw new TypeError('There is nothing that this was typed after');
  return { client, seq, start, time, after, ops: [{ ...op, after: [client, endOf(last) - 1], write: [{ ...op.write[0]!, insert: letter }] }] };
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

// What both sides know of a person: their last change, and how many of whose they knew of then.
interface Person {
  last?: Change;
  readonly known: Map<number, number>;
}
const newPerson = (): Person => ({ known: new Map() });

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

  // Whole ones.
  letters(value: string): void {
    const letters = [...value];
    this.uint(letters.length);
    for (const letter of letters) this.uint(letter.codePointAt(0)!);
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
    if (!person) this.#people.set(client, (person = newPerson()));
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

  place({ seq, start }: Beginning, { last }: Person): void {
    const next = nextPlace(last);
    this.int(seq - next.seq);
    this.int(start - next.start);
  }

  beginning({ time, after }: Beginning, { last, known }: Person): void {
    this.int(time - (last ? last.time + 1 : 1));
    const news = Object.entries(after);
    this.uint(news.length);
    for (const [other, count] of news) {
      const client = Number(other);
      this.client(client, 0);
      this.int(count - (known.get(client) ?? 0));
      known.set(client, count);
    }
  }

  ops(ops: readonly ChangeOp[]): void {
    this.uint(ops.length);
    for (const op of ops) this.op(op);
  }

  op(op: ChangeOp): void {
    const fields = op as Readonly<Record<string, unknown>>, kind = KINDS.findIndex(([own]) => Object.hasOwn(fields, own));
    this.byte(kind);
    for (const [key, type] of Object.entries(KINDS[kind]![1])) (FIELDS[type] as Field<unknown>).write(this, entryOf(fields, key));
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
    for (const key of keys) this.value(entryOf(value, key));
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

  letters(): string[] {
    return Array.from({ length: this.count() }, () => {
      const code = this.uint(), letter = code <= 0x10ffff ? String.fromCodePoint(code) : '';
      return isOneLetter(letter) ? letter : fail();
    });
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
    if (!person) this.#people.set(client, (person = newPerson()));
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

  place({ last }: Person): Pick<Change, 'seq' | 'start'> {
    const next = nextPlace(last);
    return { seq: next.seq + this.int(), start: next.start + this.int() };
  }

  beginning({ last, known }: Person): Pick<Change, 'time' | 'after'> {
    const time = (last ? last.time + 1 : 1) + this.int(), count = this.count();
    if (!count) return { time, after: NOTHING_NEW };
    const after: Record<number, number> = {};
    for (let i = 0; i < count; i++) {
      const [other] = this.client() ?? fail(), its = (known.get(other) ?? 0) + this.int();
      known.set(other, its);
      after[other] = its;
    }
    return { time, after };
  }

  ops(): ChangeOp[] {
    return Array.from({ length: this.count() }, () => this.op());
  }

  op(): ChangeOp {
    const [, fields] = KINDS[this.byte()] ?? fail(), op: Record<string, unknown> = {};
    for (const [key, type] of Object.entries(fields)) {
      const value = FIELDS[type].read(this);
      if (value !== undefined) setEntry(op, key, value);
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
