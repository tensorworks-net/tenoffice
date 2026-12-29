// An ordered collection that several people can change at once and all end up with the same order: the characters of a
// text, the items of a list, the rows of a sheet. Every element has an id that never changes. Deleted ones stay, hidden,
// so that what others put next to them still finds its place, and so that a deletion can be taken back.
//
// Elements that came in together are held as one run, which is split when something happens to a part of it. A text that
// was opened from a file is a single run until someone edits it, however long it is.
//
// The order of what several people insert at the same place is settled so that nobody's words are mixed with another's (see
// "The Art of the Fugue" by Weidner and Kleppmann). Every element hangs on one of the two that it was put between: on the
// one after it if that was itself put right after the one before it, else on the one before it. That makes a tree, in which
// only those that hang on the same side of the same element have to be compared, however much is around them.
//
// Stretches of a text can be shown elsewhere than where they are (arrangement.ts). An index always counts elements as they are
// shown; the order of runs is that of the sequence.

import { rearranging, type Move, type Stretch } from '../document/rearranging.ts';
import { arranged, Segments, type Arrangement, type Shift } from './arrangement.ts';
import { ByCounter } from './by-counter.ts';

export type Id = readonly [client: number, counter: number];
export type IdRange = readonly [client: number, counter: number, length: number];

// Elements the collection began with: client 0, counted from 0.
export const BASE = 0;

export interface Run<S> {
  readonly client: number;
  readonly counter: number;    // of the first element; the others follow
  length: number;
  readonly left: Id | null;    // what the first element was put after, and before: null at the ends
  readonly right: Id | null;
  readonly replacing?: boolean; // writing in place of what was on the left
  before: Run<S>[] | undefined; // what hangs on the first element and comes before it, in order
  after: Run<S>[] | undefined; // what hangs on the last one and comes after it
  visible: boolean;            // it is in the document
  touched: boolean;            // something happened to it that the document does not show yet
  value: unknown;              // the content while it is not in the document
  state: S | undefined;        // whatever else the owner knows about these elements. Shared by the parts of a split run
  chunk: Chunk<S>;
}

interface Chunk<S> {
  readonly runs: Run<S>[];
  length: number;
  visible: number;
  touched: boolean;            // one of its runs is
}

export interface Place<S> {
  readonly run: Run<S>;
  readonly offset: number;
}

// A stretch that is shown right behind a place: all that comes after one element (null: from the beginning), up to another.
export interface Moved {
  readonly place: Id;
  readonly after: Id | null;
  readonly last: Id;
}

interface Arranged extends Arrangement {
  readonly moved: readonly Moved[];
  readonly ids: readonly (Id | null)[];    // what is right before each cut
  readonly names: ReadonlySet<string>;
  now?: { readonly revision: number; readonly segments: Segments };
}

const CHUNK = 64;              // runs in one at least before it is divided

export class Sequence<S> {
  revision = 0;                // another one whenever elements come, go, or get another place, hidden ones too
  readonly #chunks: Chunk<S>[] = [{ runs: [], length: 0, visible: 0, touched: false }];
  readonly #clients = new Map<number, ByCounter<Run<S>>>();
  #near: { readonly run: Run<S>; readonly index: number } | undefined; // the last run that was looked for, as long as its index is right
  readonly #roots: Run<S>[] = []; // what was put at the beginning, and hangs on nothing
  #arranged: Arranged | undefined; // if anything has been moved
  readonly #splitValue: (value: unknown, offset: number) => readonly [unknown, unknown];

  // `split` divides the content of a run that is not in the document.
  constructor(length: number, split: (value: unknown, offset: number) => readonly [unknown, unknown]) {
    this.#splitValue = split;
    if (!length) return;
    const run = this.#run(BASE, 0, length, null, null);
    run.visible = true;
    this.#roots.push(run);
    this.#insert(undefined, run);
  }

  get length(): number {
    return this.#chunks.reduce((sum, chunk) => sum + chunk.visible, 0);
  }

  #run(client: number, counter: number, length: number, left: Id | null, right: Id | null, replacing = false): Run<S> {
    return {
      client, counter, length, left, right, replacing, before: undefined, after: undefined, visible: false, touched: false, value: undefined, state: undefined,
      chunk: this.#chunks[0]!,
    };
  }

  // ---- finding ----

  find([client, counter]: Id): Place<S> {
    const run = this.#clients.get(client)?.before(counter);
    if (!run || counter >= run.counter + run.length) throw new RangeError(`There is no element ${client}.${counter}`);
    return { run, offset: counter - run.counter };
  }

  // Whether all of a range is here, in runs that are as they should be.
  has([client, counter, length]: IdRange, isFit: (run: Run<S>) => boolean = () => true): boolean {
    const end = counter + length;
    if (length > 0) for (const run of this.#clients.get(client)?.from(counter) ?? []) {
      if (run.counter > counter || counter >= run.counter + run.length || !isFit(run)) return false;
      counter = run.counter + run.length;
      if (counter >= end) return true;
    }
    return counter >= end;
  }

  // The visible element at an index.
  at(index: number): Place<S> {
    if (!this.#arranged) return this.#at(index);
    const [stretch] = this.#segments.stretches(index, 1);
    if (!stretch) throw new RangeError('There is no such element');
    return this.#at(stretch.at);
  }

  // The one before which there are so many visible ones in the sequence. Who asks for many asks for one after the other, so it looks
  // from the last one on.
  #at(index: number): Place<S> {
    const near = this.#near && index >= this.#near.index ? this.#near : undefined;
    let chunk = near ? this.#chunks.indexOf(near.run.chunk) : 0, before = near ? near.index : 0;
    let i = near ? near.run.chunk.runs.indexOf(near.run) : 0;
    for (; chunk < this.#chunks.length; chunk++, i = 0) {
      const { runs, visible } = this.#chunks[chunk]!;
      if (!i && index >= before + visible) {
        before += visible;
        continue;
      }
      for (; i < runs.length; i++) {
        const run = runs[i]!;
        if (!run.visible) continue;
        if (index < before + run.length) {
          this.#near = { run, index: before };
          return { run, offset: index - before };
        }
        before += run.length;
      }
    }
    throw new RangeError('There is no such element');
  }

  idAt(index: number): Id {
    return idIn(this.at(index));
  }

  // How many visible elements come before a run, as they are shown.
  indexOf(run: Run<S>): number {
    const index = this.#before(run, (item) => item.visible, seen);
    return this.#arranged ? this.#segments.shownAt(this.#before(run, (item) => item.length, (item) => item.length), index).index : index;
  }

  // The same, looked for from the last place on, for who asks for one after the other.
  #indexNear(run: Run<S>): number {
    if (this.#arranged) return this.indexOf(run);
    const index = this.#ahead(run) ?? this.indexOf(run);
    this.#near = { run, index };
    return index;
  }

  #ahead(run: Run<S>): number | undefined {
    if (!this.#near) return undefined;
    let { run: { chunk }, index } = this.#near, i = chunk.runs.indexOf(this.#near.run);
    if (chunk !== run.chunk) {
      const from = this.#chunks.indexOf(chunk), to = this.#chunks.indexOf(run.chunk, from);
      if (to < 0) return undefined;
      for (; i < chunk.runs.length; i++) index += seen(chunk.runs[i]!);
      for (let between = from + 1; between < to; between++) index += this.#chunks[between]!.visible;
      [chunk, i] = [run.chunk, 0];
    }
    for (const { runs } = chunk; i < runs.length; i++) {
      if (runs[i] === run) return index;
      index += seen(runs[i]!);
    }
    return undefined;
  }

  // Where an element is among all of them, hidden ones included.
  orderOf(id: Id): number {
    const { run, offset } = this.find(id);
    return this.#before(run, (item) => item.length, (item) => item.length) + offset;
  }

  #before(run: Run<S>, ofChunk: (chunk: Chunk<S>) => number, ofRun: (run: Run<S>) => number): number {
    let sum = 0;
    for (const chunk of this.#chunks) {
      if (chunk === run.chunk) break;
      sum += ofChunk(chunk);
    }
    for (const other of run.chunk.runs) {
      if (other === run) break;
      sum += ofRun(other);
    }
    return sum;
  }

  next(run: Run<S> | undefined): Run<S> | undefined {
    if (!run) return this.#chunks.find((chunk) => chunk.runs.length)?.runs[0];
    const at = run.chunk.runs.indexOf(run);
    if (at + 1 < run.chunk.runs.length) return run.chunk.runs[at + 1];
    let index = this.#chunks.indexOf(run.chunk) + 1;
    while (index < this.#chunks.length && !this.#chunks[index]!.runs.length) index++;
    return this.#chunks[index]?.runs[0];
  }

  previous(run: Run<S> | undefined): Run<S> | undefined {
    const at = run ? run.chunk.runs.indexOf(run) : 0;
    if (at > 0) return run!.chunk.runs[at - 1];
    let index = (run ? this.#chunks.indexOf(run.chunk) : this.#chunks.length) - 1;
    while (index >= 0 && !this.#chunks[index]!.runs.length) index--;
    return this.#chunks[index]?.runs.at(-1);
  }

  // What an element inserted before the visible one at `index` stands between.
  gapAt(index: number): { readonly after: Id | null; readonly before: Id | null } {
    // If a stretch from the very beginning is shown elsewhere, nothing can come before it, and what is shown first is what follows.
    if (!index) return this.#beginning(this.#arranged?.order[this.#arranged.ids[0] ? 0 : 1]);
    const { run, offset } = this.at(index - 1);
    const after: Id = [run.client, run.counter + offset];
    if (offset + 1 < run.length) return { after, before: [run.client, run.counter + offset + 1] };
    if (!this.#arranged?.names.has(nameOf(after))) return { after, before: firstId(this.next(run)) };
    // What comes right after that in the sequence is shown elsewhere. So it is before what is shown next.
    const { order, ids } = this.#arranged, segment = ids.findIndex((id) => sameId(id, after));
    return this.#beginning(order[order.indexOf(segment) + 1]);
  }

  // Before all that is in a segment, or in the sequence.
  #beginning(segment = 0): { readonly after: Id | null; readonly before: Id | null } {
    const after = segment ? this.#arranged!.ids[segment - 1]! : null;
    return { after, before: firstId(this.next(after ? this.find(after).run : undefined)) };
  }

  // The ids of visible elements, as few ranges as they make. `stands` says for which run another one stands.
  idsAt(index: number, count: number, stands = (run: Run<S>): Run<S> => run): IdRange[] {
    if (!this.#arranged) return this.#idsAt(index, count, stands);
    return this.#segments.stretches(index, count).flatMap(({ at, count }) => this.#idsAt(at, count, stands));
  }

  #idsAt(index: number, count: number, stands: (run: Run<S>) => Run<S>): IdRange[] {
    const ranges: [number, number, number][] = [];
    let place: Place<S> | undefined = count ? this.#at(index) : undefined;
    while (place && count > 0) {
      const { run, offset }: Place<S> = place;
      if (run.visible) {
        const { client, counter } = stands(run), length = Math.min(count, run.length - offset), last = ranges.at(-1);
        if (last && last[0] === client && last[1] + last[2] === counter + offset) last[2] += length;
        else ranges.push([client, counter + offset, length]);
        count -= length;
      }
      const next = this.next(run);
      place = next && { run: next, offset: 0 };
    }
    if (count > 0) throw new RangeError('There are not that many elements');
    return ranges;
  }

  // ---- changing ----

  // Puts in what someone inserted between two elements, where everyone else will put it too. It is not visible yet.
  integrate(client: number, counter: number, length: number, left: Id | null, right: Id | null, replacing = false): Run<S> {
    const run = this.#run(client, counter, length, left, right, replacing);
    const following = right ? this.#startingWith(right) : undefined, preceding = left ? this.#endingWith(left) : undefined;
    const isBefore = following !== undefined && sameId(following.left, left);
    const siblings = isBefore ? (following.before ??= []) : preceding ? (preceding.after ??= []) : this.#roots;
    let at = siblings.length;
    while (at > 0 && this.#isBefore(run, siblings[at - 1]!)) at--;
    const next = siblings[at], last = siblings.at(-1);
    const place = next ? firstOf(next) : isBefore ? following : this.next(last ? lastOf(last) : preceding);
    siblings.splice(at, 0, run);
    this.#insert(place, run);
    return run;
  }

  // The run that ends with an element, if more can simply be added to it: it is not in the document yet, nobody has done
  // anything to it, and nothing hangs on that element.
  growing(last: Id): Run<S> | undefined {
    const { run, offset } = this.find(last);
    const isLast = offset + 1 === run.length && !run.after?.length && !this.#arranged?.names.has(nameOf(last));
    return isLast && !run.visible && run.state === undefined ? run : undefined;
  }

  // What `integrate` and `join` would come to for elements that go on from such a run, with the same right neighbor.
  grow(run: Run<S>, length: number, value: unknown): void {
    this.revision++;
    run.length += length;
    run.chunk.length += length;
    run.value = value;
    this.touch(run);
  }

  // Of two that hang on the same side of the same element. Any rule would do that is the same for all; with this one, what
  // two people write from the end to the beginning is not mixed either. The places of a stretch that is moved in several parts stand
  // between the same two, and stay in the order in which they come.
  #isBefore(a: Run<S>, b: Run<S>): boolean {
    if (sameId(a.right, b.right)) {
      // Keep the word someone replaced before what another person typed after it.
      if (!!a.replacing !== !!b.replacing) return !!a.replacing;
      return a.client < b.client;
    }
    return !a.right || (b.right !== null && this.orderOf(a.right) > this.orderOf(b.right));
  }

  // The runs that make up a range of ids, split so that they hold nothing else.
  *covering([client, counter, length]: IdRange): Generator<Run<S>> {
    const end = counter + length;
    while (counter < end) {
      let { run, offset } = this.find([client, counter]);
      if (offset) run = this.split(run, offset);
      if (counter + run.length > end) this.split(run, end - counter);
      counter += run.length;
      yield run;
    }
  }

  // The runs from one element to another, in order, hidden ones included, split so that they hold nothing else. There may be
  // many such pairs, as `arePairs` has it. With the index that a run has, or would have.
  *between(pairs: readonly Id[]): Generator<{ readonly run: Run<S>; readonly index: number }> {
    for (let i = 0; i < pairs.length; i += 2) {
      let run: Run<S> | undefined = this.#startingWith(pairs[i]!);
      const last = this.#endingWith(pairs[i + 1]!);
      while (run) {
        const next: Run<S> | undefined = run === last ? undefined : this.next(run); // before the caller can split it
        yield { run, index: this.#indexNear(run) };
        run = next;
      }
    }
  }

  // Whether these go from one element to one that is not before it, and each pair begins after the end of the last.
  arePairs(ids: readonly Id[]): boolean {
    let chunk = 0, at = 0, last = -1;
    return ids.length % 2 === 0 && ids.every((id, i) => {
      const { run, offset } = this.find(id), here = this.#chunks.indexOf(run.chunk, chunk);
      if (here !== chunk) at = 0;
      const now = here < 0 ? -1 : run.chunk.runs.indexOf(run, at);
      if (now < 0 || (here === chunk && now === at && offset < last + (i % 2 ? 0 : 1))) return false;
      [chunk, at, last] = [here, now, offset];
      return true;
    });
  }

  // The first and the last element of each of some stretches of visible ones, which go from the beginning to the end.
  endsOf(stretches: Iterable<readonly [index: number, count: number]>): Id[] {
    const all: Stretch[] = [];
    let last = -1;
    for (const [index, count] of stretches) {
      if (index <= last || count < 1) throw new RangeError('It is before the last one');
      last = index + count - 1;
      if (this.#arranged) for (const { at, count: some } of this.#segments.stretches(index, count)) all.push([at, some]);
      else all.push([index, count]);
    }
    const idAt = (index: number): Id => idIn(this.#at(index));
    return (this.#arranged ? all.sort(([a], [b]) => a - b) : all).flatMap(([at, count]) => [idAt(at), idAt(at + count - 1)]);
  }

  touch(run: Run<S>): void {
    run.touched = run.chunk.touched = true;
  }

  // The runs that were touched, as they are shown, each with the index it has, or would have. They are not touched any more.
  takeTouched(): { readonly run: Run<S>; readonly index: number }[] {
    const result: { run: Run<S>; index: number; rank: number }[] = [];
    let start = 0, before = 0;
    for (const chunk of this.#chunks) {
      if (chunk.touched) {
        let index = start, order = before;
        for (const run of chunk.runs) {
          if (run.touched) result.push({ run, ...(this.#arranged ? this.#segments.shownAt(order, index) : { index, rank: 0 }) });
          if (run.visible) index += run.length;
          order += run.length;
          run.touched = false;
        }
        chunk.touched = false;
      }
      start += chunk.visible;
      before += chunk.length;
    }
    return this.#arranged ? result.sort((a, b) => a.rank - b.rank) : result;
  }

  // All runs as they are shown, with the places by which they come to be there: that behind which a run is shown, if it has been moved,
  // that behind which this one is, and so on.
  *shown(): Generator<{ readonly run: Run<S>; readonly places: readonly Id[] }> {
    if (!this.#arranged) {
      for (const run of this.runs()) yield { run, places: [] };
      return;
    }
    const { order, ids } = this.#arranged;
    for (const segment of order) {
      const places = this.#placesOf(segment);
      const before = segment ? ids[segment - 1]! : null, last = ids[segment] && this.find(ids[segment]).run;
      if (last === null) continue;         // the cut is at the very beginning
      for (let run = this.next(before ? this.find(before).run : undefined); run; run = run === last ? undefined : this.next(run)) yield { run, places };
    }
  }

  #placesOf(segment: number): readonly Id[] {
    const { holders, moved, ids } = this.#arranged!, places: Id[] = [];
    for (let holder; (holder = holders[segment]!) >= 0; ) {
      const { place } = moved[holder]!;
      places.push(place);
      segment = ids.findIndex((id) => sameId(id, place)); // which ends with the place
    }
    return places;
  }

  // All runs in order.
  *runs(which: 'all' | 'touched' = 'all'): Generator<Run<S>> {
    for (const chunk of this.#chunks) {
      if (which === 'all') yield* chunk.runs;
      else if (chunk.touched) for (const run of chunk.runs) if (run.touched) yield run;
    }
  }

  setVisible(run: Run<S>, visible: boolean): void {
    if (run.visible === visible) return;
    this.revision++;
    this.#near = undefined;
    run.visible = visible;
    run.chunk.visible += visible ? run.length : -run.length;
  }

  // Divides a run; what is after `offset` is returned, `run` keeps what is before.
  split(run: Run<S>, offset: number): Run<S> {
    const rest: Run<S> = {
      client: run.client,
      counter: run.counter + offset,
      length: run.length - offset,
      left: [run.client, run.counter + offset - 1],
      right: run.right,
      before: undefined,
      after: run.after,
      visible: run.visible,
      touched: run.touched,
      value: undefined,
      state: run.state,
      chunk: run.chunk,
    };
    if (!run.visible) [run.value, rest.value] = this.#splitValue(run.value, offset);
    run.length = offset;
    run.after = [rest];
    run.chunk.runs.splice(run.chunk.runs.indexOf(run) + 1, 0, rest);
    this.#index(rest);
    this.#divide(run.chunk);
    return rest;
  }

  // Joins a run to the one before it if it simply goes on from there, as typing does.
  join(run: Run<S>): void {
    const at = run.chunk.runs.indexOf(run);
    const previous = run.chunk.runs[at - 1];
    if (
      !previous || previous.client !== run.client || previous.counter + previous.length !== run.counter ||
      !previous.visible || !run.visible || previous.touched || run.touched || previous.state !== run.state ||
      previous.after?.length !== 1 || previous.after[0] !== run || !sameId(previous.right, run.right) ||
      this.#arranged?.names.has(nameOf(run.left!))
    ) return;
    this.#near = undefined;
    previous.length += run.length;
    previous.after = run.after;
    run.chunk.runs.splice(at, 1);
    this.#clients.get(run.client)!.remove(run);
  }

  // ---- stretches that are shown elsewhere ----

  // Shows these where they have been moved to, the latest at the end, and all others where they are. Returns how what is visible comes to
  // be shown like that.
  arrange(moved: readonly Moved[]): Move[] {
    const before = this.#stretchesShown;
    this.revision++;
    this.#near = undefined;
    this.#arranged = undefined;
    if (moved.length) {
      const all = moved.flatMap(({ place, after, last }) => [after, last, place]), offsets = this.#measure(all).map(({ all }) => all);
      const shifts = moved.map((_, i): Shift => ({ from: offsets[3 * i]!, to: offsets[3 * i + 1]!, place: offsets[3 * i + 2]! }));
      const arrangement = arranged(shifts), idOf = new Map(offsets.map((offset, i) => [offset, all[i]!]));
      const ids = arrangement.cuts.map((cut) => idOf.get(cut)!);
      this.#arranged = { ...arrangement, moved, ids, names: new Set(ids.map((id) => id && nameOf(id)).filter((name) => name !== null)) };
    }
    return rearranging(before, this.#stretchesShown);
  }

  // How a stretch of visible elements can be named so that all that is in it goes along: what comes before each part of it in the
  // sequence, and its last element.
  partsOf(index: number, count: number): Pick<Moved, 'after' | 'last'>[] {
    const parts: { readonly holder: number; readonly at: number; last: number }[] = [];
    for (const { at, count: some, segment } of this.#arranged ? this.#segments.stretches(index, count) : [{ at: index, count, segment: 0 }]) {
      const holder = this.#arranged?.holders[segment] ?? -1, last = at + some - 1, around = parts.findLastIndex((part) => part.holder === holder);
      // What is between two parts of the same has its place there, and goes along with it.
      if (around < 0) parts.push({ holder, at, last });
      else [parts[around]!.last, parts.length] = [last, around + 1];
    }
    return parts.map(({ at, last }) => {
      const { run, offset } = this.#at(at), previous = offset ? undefined : this.previous(run);
      return { after: offset ? [run.client, run.counter + offset - 1] : previous ? lastId(previous) : null, last: idIn(this.#at(last)) };
    });
  }

  // How many elements, and how many visible ones, come before the cut that is right after each of these.
  #measure(ids: readonly (Id | null)[]): { readonly all: number; readonly visible: number }[] {
    for (const id of ids) if (id) this.#endingWith(id);
    const before = new Map<Chunk<S>, { readonly all: number; readonly visible: number }>();
    let all = 0, visible = 0;
    for (const chunk of this.#chunks) {
      before.set(chunk, { all, visible });
      all += chunk.length;
      visible += chunk.visible;
    }
    return ids.map((id) => {
      if (!id) return { all: 0, visible: 0 };
      const { run: last } = this.find(id);
      let { all, visible } = before.get(last.chunk)!;
      for (const run of last.chunk.runs) {
        all += run.length;
        visible += seen(run);
        if (run === last) break;
      }
      return { all, visible };
    });
  }

  // What is visible, as it is shown.
  get #stretchesShown(): readonly Stretch[] {
    return this.#arranged ? this.#segments.visible : [[0, this.length]];
  }

  // The segments as they are now.
  get #segments(): Segments {
    const arranged = this.#arranged!;
    if (arranged.now?.revision !== this.revision) arranged.now = { revision: this.revision, segments: new Segments(arranged.order, this.#measure(arranged.ids), this.length) };
    return arranged.now.segments;
  }

  // ---- runs ----

  #startingWith(id: Id): Run<S> {
    const { run, offset } = this.find(id);
    return offset ? this.split(run, offset) : run;
  }

  #endingWith(id: Id): Run<S> {
    const { run, offset } = this.find(id);
    if (offset + 1 < run.length) this.split(run, offset + 1);
    return run;
  }

  #insert(before: Run<S> | undefined, run: Run<S>): void {
    this.revision++;
    const chunk = before?.chunk ?? this.#chunks.at(-1)!;
    run.chunk = chunk;
    chunk.runs.splice(before ? chunk.runs.indexOf(before) : chunk.runs.length, 0, run);
    chunk.length += run.length;
    chunk.visible += run.visible ? run.length : 0;
    this.#index(run);
    this.#divide(chunk);
  }

  #index(run: Run<S>): void {
    let runs = this.#clients.get(run.client);
    if (!runs) this.#clients.set(run.client, (runs = new ByCounter()));
    runs.add(run);
  }

  // Chunks get longer as they get more, so that looking through both stays quick with very many runs.
  #divide(chunk: Chunk<S>): void {
    const most = Math.max(CHUNK, this.#chunks.length);
    if (chunk.runs.length <= most) return;
    const rest: Chunk<S> = { runs: chunk.runs.splice(most >> 1), length: 0, visible: 0, touched: chunk.touched };
    for (const run of rest.runs) {
      run.chunk = rest;
      rest.length += run.length;
      if (run.visible) rest.visible += run.length;
    }
    chunk.length -= rest.length;
    chunk.visible -= rest.visible;
    this.#chunks.splice(this.#chunks.indexOf(chunk) + 1, 0, rest);
  }
}

// Of an element and all that hangs on it.
function firstOf<S>(run: Run<S>): Run<S> {
  while (run.before?.length) run = run.before[0]!;
  return run;
}
function lastOf<S>(run: Run<S>): Run<S> {
  while (run.after?.length) run = run.after.at(-1)!;
  return run;
}

const firstId = <S>(run: Run<S> | undefined): Id | null => (run ? [run.client, run.counter] : null);
const lastId = <S>(run: Run<S>): Id => [run.client, run.counter + run.length - 1];
const idIn = <S>({ run, offset }: Place<S>): Id => [run.client, run.counter + offset];
const nameOf = ([client, counter]: Id): string => `${client}.${counter}`;
const seen = (run: Run<unknown>): number => (run.visible ? run.length : 0);
const sameId = (a: Id | null, b: Id | null): boolean => a === b || (a !== null && b !== null && a[0] === b[0] && a[1] === b[1]);
