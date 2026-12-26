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

const CHUNK = 64;              // runs in one at least before it is divided

export class Sequence<S> {
  revision = 0;                // another one whenever elements come, go, or get another place, hidden ones too
  readonly #chunks: Chunk<S>[] = [{ runs: [], length: 0, visible: 0, touched: false }];
  readonly #clients = new Map<number, Run<S>[]>(); // each in the order of counters
  readonly #roots: Run<S>[] = []; // what was put at the beginning, and hangs on nothing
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

  #run(client: number, counter: number, length: number, left: Id | null, right: Id | null): Run<S> {
    return {
      client, counter, length, left, right, before: undefined, after: undefined, visible: false, touched: false, value: undefined, state: undefined,
      chunk: this.#chunks[0]!,
    };
  }

  // ---- finding ----

  find([client, counter]: Id): Place<S> {
    const runs = this.#clients.get(client) ?? [];
    const run = runs[lastBefore(runs, counter)];
    if (!run || counter >= run.counter + run.length) throw new RangeError(`There is no element ${client}.${counter}`);
    return { run, offset: counter - run.counter };
  }

  // Whether all of a range is here, in runs that are as they should be.
  has([client, counter, length]: IdRange, isFit: (run: Run<S>) => boolean = () => true): boolean {
    const runs = this.#clients.get(client) ?? [], end = counter + length;
    for (let i = lastBefore(runs, counter); counter < end; i++) {
      const run = runs[i];
      if (!run || run.counter > counter || counter >= run.counter + run.length || !isFit(run)) return false;
      counter = run.counter + run.length;
    }
    return true;
  }

  // The visible element at an index.
  at(index: number): Place<S> {
    for (const chunk of this.#chunks) {
      if (index >= chunk.visible) {
        index -= chunk.visible;
        continue;
      }
      for (const run of chunk.runs) {
        if (!run.visible) continue;
        if (index < run.length) return { run, offset: index };
        index -= run.length;
      }
    }
    throw new RangeError('There is no such element');
  }

  idAt(index: number): Id {
    const { run, offset } = this.at(index);
    return [run.client, run.counter + offset];
  }

  // How many visible elements come before a run.
  indexOf(run: Run<S>): number {
    return this.#before(run, (item) => item.visible, (item) => (item.visible ? item.length : 0));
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
    if (!index) return { after: null, before: firstId(this.next(undefined)) };
    const { run, offset } = this.at(index - 1);
    const after: Id = [run.client, run.counter + offset];
    return { after, before: offset + 1 < run.length ? [run.client, run.counter + offset + 1] : firstId(this.next(run)) };
  }

  // The ids of visible elements, as few ranges as they make. `stands` says for which run another one stands.
  idsAt(index: number, count: number, stands = (run: Run<S>): Run<S> => run): IdRange[] {
    const ranges: [number, number, number][] = [];
    let place: Place<S> | undefined = count ? this.at(index) : undefined;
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
  integrate(client: number, counter: number, length: number, left: Id | null, right: Id | null): Run<S> {
    const run = this.#run(client, counter, length, left, right);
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
    return offset + 1 === run.length && !run.visible && run.state === undefined && !run.after?.length ? run : undefined;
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
  // two people write from the end to the beginning is not mixed either.
  #isBefore(a: Run<S>, b: Run<S>): boolean {
    if (sameId(a.right, b.right)) return a.client < b.client;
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
    const walk = new Walk(this.#chunks);
    for (let i = 0; i < pairs.length; i += 2) {
      let run: Run<S> | undefined = this.#startingWith(pairs[i]!);
      const last = this.#endingWith(pairs[i + 1]!);
      while (run) {
        const next: Run<S> | undefined = run === last ? undefined : this.next(run); // before the caller can split it
        yield { run, index: walk.to(run) };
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
    const walk = new Walk(this.#chunks), result: Id[] = [];
    for (const [index, count] of stretches) for (const at of [index, index + count - 1]) {
      const { run, offset } = walk.at(at);
      result.push([run.client, run.counter + offset]);
    }
    return result;
  }

  touch(run: Run<S>): void {
    run.touched = run.chunk.touched = true;
  }

  // The runs that were touched, in order, each with the index it has, or would have. They are not touched any more.
  takeTouched(): { readonly run: Run<S>; readonly index: number }[] {
    const result: { run: Run<S>; index: number }[] = [];
    let start = 0;
    for (const chunk of this.#chunks) {
      if (chunk.touched) {
        let index = start;
        for (const run of chunk.runs) {
          if (run.touched) result.push({ run, index });
          if (run.visible) index += run.length;
          run.touched = false;
        }
        chunk.touched = false;
      }
      start += chunk.visible;
    }
    return result;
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
      previous.after?.length !== 1 || previous.after[0] !== run || !sameId(previous.right, run.right)
    ) return;
    previous.length += run.length;
    previous.after = run.after;
    run.chunk.runs.splice(at, 1);
    const runs = this.#clients.get(run.client)!;
    runs.splice(lastBefore(runs, run.counter), 1);
  }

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
    if (!runs) this.#clients.set(run.client, (runs = []));
    runs.splice(lastBefore(runs, run.counter) + 1, 0, run);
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

// Finds one place after another without looking through all that comes before it each time. The runs behind the last place
// may be split meanwhile, but none may come or go before it.
class Walk<S> {
  readonly #chunks: readonly Chunk<S>[];
  #chunk = 0;
  #start = 0;                  // the index of the first element of the chunk
  #run = 0;                    // in the chunk
  #before = 0;                 // how many visible elements of the chunk are before that run

  constructor(chunks: readonly Chunk<S>[]) {
    this.#chunks = chunks;
  }

  #nextChunk(): void {
    this.#start += this.#chunks[this.#chunk]!.visible;
    this.#chunk++;
    this.#run = this.#before = 0;
    if (this.#chunk >= this.#chunks.length) throw new RangeError('There is no such element, or it is before the last one');
  }

  // The index of a run.
  to(run: Run<S>): number {
    while (this.#chunks[this.#chunk] !== run.chunk) this.#nextChunk();
    for (const { runs } = run.chunk; runs[this.#run] !== run; this.#run++) {
      const other = runs[this.#run];
      if (!other) throw new RangeError('It is before the last one');
      if (other.visible) this.#before += other.length;
    }
    return this.#start + this.#before;
  }

  // The visible element at an index.
  at(index: number): Place<S> {
    while (index >= this.#start + this.#chunks[this.#chunk]!.visible) this.#nextChunk();
    for (const { runs } = this.#chunks[this.#chunk]!; ; this.#run++) {
      const run = runs[this.#run]!, offset = index - this.#start - this.#before;
      if (offset < 0) throw new RangeError('It is before the last one');
      if (!run.visible) continue;
      if (offset < run.length) return { run, offset };
      this.#before += run.length;
    }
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
const sameId = (a: Id | null, b: Id | null): boolean => a === b || (a !== null && b !== null && a[0] === b[0] && a[1] === b[1]);

// Of runs in order, the last that begins at or before a counter; -1 if none does.
function lastBefore<S>(runs: readonly Run<S>[], counter: number): number {
  let low = 0, high = runs.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (runs[middle]!.counter <= counter) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}
