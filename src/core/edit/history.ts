// All changes that a replica has taken in: who made them, what they knew when they did, and which operation it was that
// brought something in. Letters typed one behind the other are one entry, until some of them are undone.
import { append } from '../lists.ts';
import { opLength, type Change, type ChangeOp, type ChangeRange, type Heard, type Version } from './change.ts';
import { countIn, NOTHING, raised, together, type Known } from './known.ts';
import type { Id } from './sequence.ts';
import { lengthOf, nextLetter, NOTHING_NEW, partOf, typing, versionOf, writingOf } from './typing.ts';

export interface Applied {
  readonly client: number;
  readonly seq: number;                    // of the first, if it is a stretch
  readonly start: number;                  // the counter its first operation begins at: each client counts for itself
  readonly after: Version;
  readonly ops: readonly ChangeOp[];
  // How many changes its maker knew, this one included, when they last heard of others. That settles which of two changes is the
  // later: `isLater`. All that somebody does without hearing of anything has the same, or of two who sort a table at the same
  // time, each in several changes, one would come out on top here and the other there.
  readonly time: number;
  readonly knows: Known;                   // what its maker knew of the others by then
  readonly at: number;                     // in the order they came here
  count: number;                           // of changes
  letters: string[];                       // that follow the first change, in pieces
  heard: number[];                         // before which letter, of whom, how many: one after the other
  starts?: number[];                       // the counter of each operation, if there are several
  off: boolean;                            // undone
  switches?: Switch[];                     // what has been said about that, the latest at the end
  depth: number;                           // 0 if it undoes nothing, else one more than any that it undoes
}

export interface Switch {
  readonly by: Applied;
  readonly off: boolean;
}

interface Person {
  readonly index: number;                  // in what others know (known.ts)
  readonly entries: Applied[];
  readonly told: Map<number, number>;      // how many changes of somebody else they last said they knew
  knows: Known;                            // that, and what it implies
  known: number;                           // how many of theirs are here
  time: number;                            // of their last change
  remembered: number;
}
type News = readonly [client: number, count: number];

// Then another entry begins, or the letters of a long session would be put together again for each one that is sent.
const LONG = 1000;
const NONE: never[] = [];

export class History {
  readonly #people = new Map<number, Person>();
  readonly #epoch: number | undefined;
  readonly #stirred = new Set<number>();   // who may have done something that newsFor() has not told
  readonly #marked = new Map<number, number>(); // how many were known of those who have done something since mark()
  #asked: { readonly change: object; readonly before: Known; readonly knows: Known } | undefined; // the last that knownBy was
  #count = 0;                              // of entries there have ever been

  // The epoch counts as someone who has made one change, which everybody has to know.
  constructor(epoch?: number) {
    this.#epoch = epoch;
    if (epoch !== undefined) this.#person(epoch).known = 1;
  }

  #person(client: number): Person {
    let person = this.#people.get(client);
    if (!person) this.#people.set(client, (person = { index: this.#people.size, entries: [], told: new Map(), knows: NOTHING, known: 0, time: 0, remembered: 0 }));
    return person;
  }

  get version(): Version {
    const version: Record<number, number> = {};
    for (const [client, { known }] of this.#people) version[client] = known;
    return version;
  }

  // What had to be remembered on account of someone's changes beside what is in them: a small one can delete or format thousands
  // of words that have nothing else in common. A room does not let one person fill its memory with that.
  remember(client: number, count: number): void {
    this.#person(client).remembered += count;
  }

  rememberedFor(client: number): number {
    return this.#people.get(client)?.remembered ?? 0;
  }

  // How many changes of someone are here.
  known(client: number): number {
    return this.#people.get(client)?.known ?? 0;
  }

  // How many changes of `other` someone knew, by the last of theirs that is here.
  knownTo(client: number, other: number): number {
    return this.#in(this.#people.get(client)?.knows ?? NOTHING, other);
  }

  // The same for the maker of a change, which comes after that.
  knownBy(change: Pick<Change, 'client' | 'after'>, other: number): number {
    return this.#in(this.#knownWith(change), other);
  }

  // Whether whoever made a change knew another one by then.
  knew(by: Applied, other: Applied): boolean {
    return (by.client === other.client ? by.seq : this.#in(by.knows, other.client)) >= other.seq;
  }

  // How many changes of `other` someone has said they knew.
  toldBy(client: number, other: number): number {
    return this.#people.get(client)?.told.get(other) ?? 0;
  }

  #in(knows: Known, client: number): number {
    const person = this.#people.get(client);
    return person ? countIn(knows, person.index) : 0;
  }

  #knownWith(change: Pick<Change, 'client' | 'after'>): Known {
    const before = this.#people.get(change.client)?.knows ?? NOTHING;
    if (this.#asked?.change !== change || this.#asked.before !== before) {
      this.#asked = { change, before, knows: this.#learn(change.client, before, newsOf(change.after)) };
    }
    return this.#asked.knows;
  }

  // Whoever knows a change knows all that its maker knew. That is there at the beginning of each entry, and what they heard
  // of after it is gone through.
  #learn(client: number, knows: Known, news: readonly (News | Heard)[]): Known {
    const todo = news.map((one): News => [one.at(-2)!, one.at(-1)!]);
    for (let next; (next = todo.pop()); ) {
      const [other, count] = next, { index } = this.#people.get(other)!, before = countIn(knows, index), entry = this.of(other, count);
      if (other === client || count <= before) continue;
      if (entry) {
        const { seq, heard } = entry, upTo = lastOf(heard.length / 3, (i) => heard[i * 3]! < count - seq);
        if (before < seq) knows = together(knows, entry.knows);
        for (let i = upTo; i >= 0 && heard[i * 3]! >= before - seq; i--) todo.push([heard[i * 3 + 1]!, heard[i * 3 + 2]!]);
      }
      knows = raised(knows, index, count);
    }
    return knows;
  }

  // What is new to someone since their last change, if they know all that is known here. It is enough to name those whose
  // makers knew of the others. But everyone names the epoch, so that it is seen at once who does not have it.
  newsFor(client: number): Version {
    const others: number[] = [];
    for (const other of this.#stirred) {
      if (other !== client && this.knownTo(client, other) < this.known(other)) others.push(other);
      else this.#stirred.delete(other);
    }
    const isFirst = this.#epoch !== undefined && !this.known(client);
    if (!others.length && !isFirst) return NOTHING_NEW;
    const news: Record<number, number> = isFirst ? { [this.#epoch!]: 1 } : {};
    let knows = this.#people.get(client)?.knows ?? NOTHING;
    // Whoever knows another one's last change knows more than they do.
    const times = new Map(others.map((other) => [other, allKnownTo(this.#people.get(other)!)]));
    for (const other of others.sort((a, b) => times.get(b)! - times.get(a)! || a - b)) {
      const count = this.known(other);
      if (this.#in(knows, other) >= count) continue;
      news[other] = count;
      knows = this.#learn(client, knows, [[other, count]]);
    }
    return news;
  }

  // ---- taking in ----

  add(change: Change): Applied {
    const { client, seq, after, ops } = change, start = this.endOf(client, seq - 1) + 1, knows = this.#knownWith(change);
    const person = this.#person(client);
    this.#stir(client);
    person.known++;
    this.#hear(person, knows);
    for (const other in after) person.told.set(Number(other), after[other]!);
    const applied: Applied = {
      client, seq, start, after, ops, time: person.time, knows, at: this.#count++, count: 1, letters: NONE, heard: NONE, off: false, depth: 0,
    };
    person.entries.push(applied);
    return applied;
  }

  // What somebody knew when they made their last change.
  #hear(person: Person, knows: Known, known = person.known): void {
    if (knows === person.knows && person.time) return;
    person.knows = knows;
    person.time = allKnownTo({ ...person, known });
  }

  // Letters behind the last change of someone. What is news to them, they heard before the first of these. Returns its
  // counter, and whether they are an entry of their own.
  type(client: number, letters: string, news: readonly Heard[]): { readonly counter: number; readonly isNew: boolean } {
    const person = this.#people.get(client)!, last = person.entries.at(-1)!, end = this.endOf(client, last.seq + last.count - 1);
    if (last.count >= LONG || last.switches) {
      const op = typing(writingOf(last.ops)!, [client, end], letters[0]!);
      this.add({ client, seq: last.seq + last.count, after: versionOf(news), ops: [op] });
      if (letters.length > 1) this.type(client, letters.slice(1), []);
      return { counter: end + 1, isNew: true };
    }
    this.#stir(client);
    for (const [, other, count] of news) {
      person.told.set(other, count);
      if (last.heard === NONE) last.heard = [];
      last.heard.push(last.count - 1, other, count);
    }
    if (news.length) this.#hear(person, this.#learn(client, person.knows, news), person.known + 1);
    if (last.letters === NONE) last.letters = [letters];
    else last.letters.push(letters);
    last.count += letters.length;
    person.known += letters.length;
    // It will not get any more, and thousands of letters by themselves take up more room than a string of them.
    if (last.count >= LONG) {
      last.letters = [last.letters.join('')];
      last.heard = last.heard.slice();
    }
    return { counter: end + 1, isNew: false };
  }

  // The letter that a change comes to, if it is just one more behind the last ones of its maker.
  letterOf({ client, seq, ops }: Change): string | undefined {
    const entries = this.#people.get(client)?.entries, before = entries?.[lastWhere(entries, (entry) => entry.seq < seq)];
    if (!before || before.switches || before.count >= LONG) return undefined;
    return nextLetter(before.ops, [client, this.endOf(client, seq - 1)], ops);
  }

  // Makes the last change of someone one stretch with the ones before, if it is such a letter.
  fold(change: Change): void {
    const letter = this.letterOf(change), { client, after } = change, person = this.#people.get(client)!;
    if (letter === undefined) return;
    person.entries.pop();
    person.known--;
    this.type(client, letter, newsOf(after));
  }

  #stir(client: number): void {
    this.#stirred.add(client);
    if (!this.#marked.has(client)) this.#marked.set(client, this.known(client));
  }

  // Remembers how things are now, to go back to it if what follows fails.
  mark(): void {
    this.#marked.clear();
  }

  // The version there was at the mark, or nothing if nothing has been added since.
  get marked(): Version | undefined {
    return this.#marked.size ? { ...this.version, ...Object.fromEntries(this.#marked) } : undefined;
  }

  // ---- finding ----

  // The entry with a change in it.
  of(client: number, seq: number): Applied | undefined {
    const entries: readonly Applied[] = this.#people.get(client)?.entries ?? NONE;
    const found = entries[lastWhere(entries, (entry) => entry.seq <= seq)];
    return found && seq < found.seq + found.count ? found : undefined;
  }

  // The last counter that someone had used by a change of theirs.
  endOf(client: number, seq: number): number {
    const entry = this.of(client, seq);
    return entry ? entry.start + lengthOf(entry.ops) + seq - entry.seq - 1 : 0;
  }

  // The entries that make up a range of changes, divided so that they hold nothing else.
  *#covering([client, seq, count]: ChangeRange): Generator<Applied> {
    for (const end = seq + count; seq < end; ) {
      let entry = this.of(client, seq)!;
      if (entry.seq < seq) entry = this.#split(entry, seq - entry.seq);
      if (entry.seq + entry.count > end) this.#split(entry, end - entry.seq);
      seq += entry.count;
      yield entry;
    }
  }

  #split(entry: Applied, count: number): Applied {
    const { client, start, at, off, switches } = entry, { entries, index } = this.#people.get(client)!, change = changeOf(entry);
    const [kept, { seq, after, ops, ...rest }] = [partOf(change, start, 0, count), partOf(change, start, count)];
    let { knows, time } = entry;
    for (const news of (change.heard ?? []).filter(([letter]) => letter < count)) {
      const now = this.#learn(client, knows, [news]);
      if (now !== knows) time = allKnownTo({ index, knows: now, known: entry.seq + news[0] + 1 });
      knows = now;
    }
    const later: Applied = {
      client, seq, start: start + lengthOf(entry.ops) + count - 1, after, ops, time, knows, at,
      count: entry.count - count, letters: rest.typed ? [rest.typed] : NONE, heard: rest.heard?.flat() ?? NONE, off, depth: 0,
      ...(switches && { switches: [...switches] }),
    };
    Object.assign(entry, { count, letters: kept.typed ? [kept.typed] : NONE, heard: kept.heard?.flat() ?? NONE });
    entries.splice(entries.indexOf(entry) + 1, 0, later);
    return later;
  }

  // ---- undoing ----

  // Switches changes off, or on again, and returns all for which that makes a difference. The latest one to say something
  // about a change is right, unless that was undone itself. So those that undo others are looked at first: each is
  // settled when it is its turn, and need not be looked at twice.
  switch(by: Applied, { undo, off }: Extract<ChangeOp, { undo: unknown }>): Applied[] {
    for (const range of undo) for (const entry of this.#covering(range)) {
      const switches = (entry.switches ??= []);
      let at = switches.length;
      while (at > 0 && isLater(switches[at - 1]!.by, by)) at--;
      switches.splice(at, 0, { by, off });
    }
    by.depth = Math.max(by.depth, this.depthOf(undo));

    const byDepth: Set<Applied>[] = [], changed: Applied[] = [];
    const look = (ranges: readonly ChangeRange[]): void => {
      for (const range of ranges) for (const entry of this.within(range)) (byDepth[entry.depth] ??= new Set()).add(entry);
    };
    look(undo);
    for (let depth = byDepth.length - 1; depth >= 0; depth--) for (const entry of byDepth[depth] ?? []) {
      const now = entry.switches?.findLast((one) => !one.by.off)?.off ?? false;
      if (now === entry.off) continue;
      entry.off = now;
      changed.push(entry);
      for (const op of entry.ops) if ('undo' in op) look(op.undo);
    }
    return changed;
  }

  // Whether all of these are undone, or none.
  areAll(undo: readonly ChangeRange[], off: boolean): boolean {
    return undo.every((range) => [...this.within(range)].every((entry) => entry.off === off));
  }

  // Of a change that undoes these.
  depthOf(undo: readonly ChangeRange[]): number {
    let depth = 0;
    for (const range of undo) for (const entry of this.within(range)) depth = Math.max(depth, entry.depth + 1);
    return depth;
  }

  // The entries that have changes of a range, which may have others as well.
  *within([client, seq, count]: ChangeRange): Generator<Applied> {
    for (let next = seq, entry; next < seq + count && (entry = this.of(client, next)); next = entry.seq + entry.count) yield entry;
  }

  // A range in as many as there are entries.
  each([client, first, count]: ChangeRange): ChangeRange[][] {
    return Array.from(this.within([client, first, count]), ({ seq, count: length }): ChangeRange[] => {
      const from = Math.max(seq, first);
      return [[client, from, Math.min(seq + length, first + count) - from]];
    });
  }

  // The entries that came here from some moment on: `at` of an entry.
  *since(at: number): Generator<Applied> {
    for (const { entries } of this.#people.values()) for (let i = lastWhere(entries, (entry) => entry.at < at) + 1; i < entries.length; i++) yield entries[i]!;
  }

  // The entry that an id is from, and the operation of it.
  appliedOf([client, counter]: Id): Applied | undefined {
    const entries = this.#people.get(client)?.entries;
    return entries?.[lastWhere(entries, ({ start }) => start <= counter)];
  }

  opOf(id: Id): ChangeOp {
    const applied = this.appliedOf(id), starts = applied ? this.startsOf(applied) : NONE;
    const at = lastWhere(starts, (start) => start <= id[1]), op = applied?.ops[at];
    if (!op || id[1] >= starts[at]! + opLength(op) + applied!.count - 1) throw new RangeError(`There is no operation ${id.join('.')}`);
    return op;
  }

  // The counter at which each operation begins. A change that is just being made may still get more of them.
  startsOf(applied: Applied): readonly number[] {
    const { start, ops } = applied;
    if (ops.length <= 1) return [start];
    const starts = (applied.starts ??= [start]);
    while (starts.length < ops.length) starts.push(starts.at(-1)! + opLength(ops[starts.length - 1]!));
    return starts;
  }

  // ---- giving out ----

  // What someone who has only the ones of `from` is missing of those of `to`, by default of all. Those who type at the same
  // time are in each other's stretches, so there need not be an order in which these could be taken in one by one.
  between(from: Version, to?: Version): Change[] {
    const found: { readonly at: number; readonly change: Change }[] = [];
    for (const client of this.#people.keys()) append(found, this.#part(client, from[client] ?? 0, to ? to[client] ?? 0 : Infinity));
    return found.sort((a, b) => a.at - b.at).map(({ change }) => change);
  }

  // The changes of one person after the first so many, up to a number of them.
  by(client: number, after: number, upTo: number): Change[] {
    return this.#part(client, after, upTo).map(({ change }) => change);
  }

  #part(client: number, after: number, upTo: number): { readonly at: number; readonly change: Change }[] {
    const entries = this.#people.get(client)?.entries ?? [], last = Math.min(this.known(client), upTo), found = [];
    if (after >= last || !entries.length) return []; // the epoch has none
    for (let i = lastWhere(entries, ({ seq }) => seq <= after + 1); i < entries.length && entries[i]!.seq <= last; i++) {
      const entry = entries[i]!, change = changeOf(entry);
      const begin = Math.max(after + 1 - entry.seq, 0), end = Math.min(entry.count, last + 1 - entry.seq);
      found.push({ at: entry.at, change: begin || end < entry.count ? partOf(change, entry.start, begin, end) : change });
    }
    return found;
  }
}

function changeOf(entry: Applied): Change {
  const { client, seq, after, ops, letters, heard: numbers } = entry, heard: Heard[] = [];
  if (letters.length > 1) entry.letters = [letters.join('')];
  for (let i = 0; i < numbers.length; i += 3) heard.push([numbers[i]!, numbers[i + 1]!, numbers[i + 2]!]);
  return { client, seq, after, ops, ...(letters.length && { typed: entry.letters[0]! }), ...(heard.length && { heard }) };
}

// What a change says its maker has heard, as it is said of a letter.
export const newsOf = (after: Version): Heard[] =>
  Object.entries(after).map(([other, count]): Heard => [0, Number(other), count]).sort(([, a], [, b]) => a - b);

// Of two changes that did not know of each other it is anyone's guess, as long as all guess the same.
export const isLater = (a: Applied, b: Applied): boolean =>
  (a.time - b.time || a.client - b.client || a.seq - b.seq) > 0;

// Whether it was undone, for somebody who knew only some of what has been said about that.
export const wasOff = ({ switches = [] }: Applied, isKnown: (by: Applied) => boolean): boolean =>
  switches.findLast(({ by }) => isKnown(by) && !wasOff(by, isKnown))?.off ?? false;

// How many changes somebody knew, their own included.
const allKnownTo = ({ index, knows, known }: Pick<Person, 'index' | 'knows' | 'known'>): number => knows.sum - countIn(knows, index) + known;

// The last of these for which something holds that holds up to some point; -1 if it never does.
const lastWhere = <T>(items: readonly T[], holds: (item: T) => boolean): number => lastOf(items.length, (i) => holds(items[i]!));

function lastOf(length: number, holds: (index: number) => boolean): number {
  let low = 0, high = length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (holds(middle)) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}
