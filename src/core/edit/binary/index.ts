// Changes as bytes, for sending and storing. A change is plain data, but for the bytes of pictures; JSON would do for the
// rest, but names are written once here, numbers as the difference from the last of their kind, and what a change shares
// with the one before by the same person is left out. In a stretch that someone typed, a letter takes a byte or three.
//
// `FORMAT` is raised when the bytes mean something else. What earlier versions of the library have written has to be read by
// later ones, for it is what the histories of documents are stored as.
import { entryOf, setEntry } from '../../entries.ts';
import type { BringOp, CarryOp, Change, ChangeOp, ChangeRange, Heard, Version } from '../change.ts';
import type { Id, IdRange } from '../sequence.ts';
import { countOf, nextLetter, NOTHING_NEW, typing, writingOf } from '../typing.ts';
import { fail, Reader, Table, Writer } from './bytes.ts';

const FORMAT = 3;

export function encodeChanges(changes: Iterable<Change>): Uint8Array {
  const out = new ChangeWriter();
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

export const decodeChanges = (bytes: Uint8Array): Change[] => [...readChanges(bytes)];

// The same, but each is read when it is asked for: reading them all at once can take a while. And for what comes from strangers:
// a few bytes can come to a great deal, so there may be so many things in one. It is a RangeError if there are more.
export function* readChanges(bytes: Uint8Array, most = Infinity): Generator<Change, void, void> {
  const from = new ChangeReader(bytes);
  if (from.byte() !== FORMAT) throw new TypeError('These are not changes in a form that is known here');
  while (!from.isAtEnd) {
    from.allow(most);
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
    yield (person.last = { client, seq, after, ops, ...(typed && { typed }), ...(heard.length && { heard }) });
  }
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
  ['carry', { object: 'name', carry: 'carried', goes: 'value' }],
  ['bring', { ...GAP, bring: 'stretch' }],
];

interface Field<T> {
  readonly write: (out: ChangeWriter, value: T) => void;
  readonly read: (from: ChangeReader) => T;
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
const RANGE: Field<IdRange> = {
  write(out, [client, counter, length]) {
    out.id([client, counter], length);
    out.uint(length);
  },
  read(from) {
    const [client, counter] = from.id() ?? fail(), length = from.uint();
    from.skipIds(client, length);
    return [client, counter, length];
  },
};
const FIELDS = {
  name: { write: (out, value) => out.name(value), read: (from) => from.name() } satisfies Field<string>,
  number: { write: (out, value) => out.uint(value), read: (from) => from.uint() } satisfies Field<number>,
  value: { write: (out, value) => out.value(value), read: (from) => from.value() } satisfies Field<unknown>,
  id: ID,
  ids: list(SOME_ID),
  stretch: {
    write(out, [after, last]) {
      out.id(after);
      out.id(last);
    },
    read: (from) => [from.id(), from.id() ?? fail()],
  } satisfies Field<BringOp['bring']>,
  ranges: list(RANGE),
  carried: list<CarryOp['carry'][number]>({
    write(out, ranges) {
      for (const range of ranges) RANGE.write(out, range);
    },
    read: (from) => [RANGE.read(from), RANGE.read(from), RANGE.read(from), RANGE.read(from)],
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

// What both sides know of a person: their last change, and how many of whose they know of.
interface Person {
  last?: Change;
  readonly known: Map<number, number>;
}
const newPerson = (): Person => ({ known: new Map() });

class ChangeWriter extends Writer {
  readonly #clients = new Table<number>();
  readonly #people = new Map<number, Person>();
  readonly #counters = new Map<number, number>();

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
}

class ChangeReader extends Reader {
  readonly #clients: number[] = [];
  readonly #people = new Map<number, Person>();
  readonly #counters = new Map<number, number>();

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
}

// ---- documents ----

// A whole document, or anything else that is plain data. What is there twice is there twice again and not copied, so that is
// for whom one trusts.
// A caller keeping an optional copy can stop at its byte budget before allocating the whole encoding.
export function encodeDocument(document: unknown, maxBytes?: number): Uint8Array {
  const out = new Writer(true, maxBytes);
  out.byte(FORMAT);
  out.value(document);
  return out.done();
}

export function decodeDocument(bytes: Uint8Array): unknown {
  const from = new Reader(bytes, { isShared: true });
  if (from.byte() !== FORMAT) throw new TypeError('This is not a document in a form that is known here');
  return from.value();
}
