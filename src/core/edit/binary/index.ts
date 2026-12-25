// Changes as bytes, for sending and storing. A change is plain data, but for the bytes of pictures; JSON would do for the
// rest, but names are written once here, numbers as the difference from the last of their kind, and what a change shares
// with the one before by the same person is left out. In a stretch that someone typed, a letter takes a byte or three.
import { entryOf, setEntry } from '../../entries.ts';
import type { Change, ChangeOp, ChangeRange, Heard, Version } from '../change.ts';
import type { Id, IdRange } from '../sequence.ts';
import { countOf, nextLetter, NOTHING_NEW, typing, writingOf } from '../typing.ts';

const FORMAT = 3;

export function encodeChanges(changes: Iterable<Change>): Uint8Array {
  const out = new Writer();
  out.byte(FORMAT);
  for (const change of changes) {
    const { client, seq, after, ops, typed = '', heard = [] } = change, person = out.person(client);
    const next = person.last && lastBefore(change), letter = next && nextLetter(person.last!.ops, next, ops);
    out.client(client, letter ? 1 : 0);
    out.int(seq - nextSeq(person.last));
    if (letter) {
      out.id(next!, typed.length + 2);
      out.letters(letter + typed);
    } else {
      out.ops(ops);
      out.letters(typed);
    }
    out.after(after, person);
    if (typed) out.heard(heard, person);
    person.last = change;
  }
  return out.done();
}

export function decodeChanges(bytes: Uint8Array): Change[] {
  const from = new Reader(bytes), changes: Change[] = [];
  if (from.byte() !== FORMAT) throw new TypeError('These are not changes in a form that is known here');
  while (!from.isAtEnd) {
    const [client, isNext] = from.client() ?? fail(), person = from.person(client), seq = nextSeq(person.last) + from.int();
    let ops: readonly ChangeOp[], typed: string;
    if (isNext) {
      const last = from.id() ?? fail(), op = writingOf(person.last?.ops ?? []) ?? fail(), letters = from.letters();
      if (!letters) fail();
      from.skipIds(client, letters.length + 1);
      ops = [typing(op, last, letters[0]!)];
      typed = letters.slice(1);
    } else {
      ops = from.ops();
      typed = from.letters();
    }
    const after = from.after(person), heard = typed ? from.heard(person) : [];
    changes.push((person.last = { client, seq, after, ops, ...(typed && { typed }), ...(heard.length && { heard }) }));
  }
  return changes;
}

const nextSeq = (last: Change | undefined): number => (last ? last.seq + countOf(last) : 1);

// What a change that only writes something puts it after, if that is something by the same person. If it is a letter, and
// all else is as it was for the last one, saying the letter is enough.
function lastBefore({ client, ops }: Change): Id | undefined {
  const last = writingOf(ops)?.after;
  return last?.[0] === client ? last : undefined;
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
  ['undo', { undo: 'changes', off: 'value' }],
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
  changes: list<ChangeRange>({
    write(out, [client, seq, count]) {
      out.client(client, 0);
      out.uint(seq);
      out.uint(count);
    },
    read: (from) => [(from.client() ?? fail())[0], from.uint(), from.uint()],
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

// What both sides know of a person: their last change, and how many of whose they know of.
interface Person {
  last?: Change;
  readonly known: Map<number, number>;
}
const newPerson = (): Person => ({ known: new Map() });

// Things that are written once and then called by number.
class Table<T> {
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

const TAGS = { null: 0, false: 1, true: 2, integer: 3, negative: 4, number: 5, string: 6, bytes: 7, array: 8, object: 9, undefined: 10 };
const LONE_SURROGATE = /\p{Surrogate}/u;

class Writer {
  #bytes = new Uint8Array(1024);
  #view = new DataView(this.#bytes.buffer);
  #length = 0;
  readonly #encoder = new TextEncoder();
  readonly #names = new Table(NAMES);
  readonly #shapes = new Table(OBJECTS.map((keys) => JSON.stringify(keys)));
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

  letters(value: string): void {
    this.#raw(this.#encoder.encode(value));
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

  after(after: Version, { known }: Person): void {
    const news = Object.entries(after);
    this.uint(news.length);
    for (const [other, count] of news) {
      const client = Number(other);
      this.client(client, 0);
      this.int(count - (known.get(client) ?? 0));
      known.set(client, count);
    }
  }

  // What came from each of the others: how many letters later than the last time, and how much more.
  heard(heard: readonly Heard[], { known }: Person): void {
    const clients = new Map<number, Heard[]>();
    for (const news of heard) {
      const all = clients.get(news[1]);
      if (all) all.push(news);
      else clients.set(news[1], [news]);
    }
    this.uint(clients.size);
    for (const [client, all] of clients) {
      this.client(client, 0);
      this.uint(all.length);
      let last = 0;
      for (const [letter, , count] of all) {
        this.uint(letter - last);
        this.uint(count - (known.get(client) ?? 0));
        last = letter;
        known.set(client, count);
      }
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

class Reader {
  readonly #bytes: Uint8Array;
  readonly #view: DataView;
  #at = 0;
  readonly #decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  readonly #names = [...NAMES];
  readonly #shapes: (readonly string[])[] = [...OBJECTS];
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

  letters(): string {
    return this.#decoder.decode(this.#raw());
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

  after({ known }: Person): Version {
    const count = this.count(), after: Record<number, number> = {};
    if (!count) return NOTHING_NEW;
    for (let i = 0; i < count; i++) {
      const [other] = this.client() ?? fail(), its = (known.get(other) ?? 0) + this.int();
      known.set(other, its);
      after[other] = its;
    }
    return after;
  }

  heard({ known }: Person): Heard[] {
    const heard: Heard[] = [], clients = this.count();
    for (let i = 0; i < clients; i++) {
      const [client] = this.client() ?? fail(), times = this.count();
      let letter = 0, count = known.get(client) ?? 0;
      for (let j = 0; j < times; j++) heard.push([(letter += this.uint()), client, (count += this.uint())]);
      known.set(client, count);
    }
    return clients > 1 ? heard.sort((a, b) => a[0] - b[0] || a[1] - b[1]) : heard;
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
