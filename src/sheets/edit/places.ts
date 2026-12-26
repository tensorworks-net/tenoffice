// Where the contents of the cells of a shared sheet are. What is in a cell is known by where it was at first, its home, and goes
// elsewhere when somebody sorts or moves rows. So what others are entering in a row meanwhile goes along with it, and nothing
// has to be written anew. Whoever sorts says which contents are to be where; whatever was there and is not spoken of goes to where
// they came from. So nothing is ever lost or there twice, whatever several people sort at the same time.
import type { CarryOp } from '../../core/edit/change.ts';
import type { Applied } from '../../core/edit/history.ts';
import { BASE, type Id, type IdRange } from '../../core/edit/sequence.ts';
import { addEntry, type Entry } from '../../core/edit/state.ts';

export type Key = number | string;         // of a row or column: its index in the beginning, or 'client.counter'

export const keyOf = ([client, counter]: Id): Key => (client === BASE ? counter : `${client}.${counter}`);
export const idOf = (key: Key): Id => (typeof key === 'number' ? [BASE, key] : (key.split('.').map(Number) as unknown as Id));

type Cell = readonly [row: Id, column: Id];
// Cells beside each other in a row, by the first of them.
interface Stretch {
  readonly home: Cell;
  readonly place: Cell;
  readonly length: number;
}
type Side = 'home' | 'place';
const other = { home: 'place', place: 'home' } as const;

const along = ([row, [client, counter]]: Cell, by: number): Cell => [row, [client, counter + by]];
const isSame = (a: Id, b: Id): boolean => a[0] === b[0] && a[1] === b[1];
// How far one is from the other, if they are in the same row and of the same columns.
const distance = ([row, [client, counter]]: Cell, [otherRow, [otherClient, otherCounter]]: Cell): number =>
  (isSame(row, otherRow) && client === otherClient ? Math.abs(counter - otherCounter) : Infinity);

// Which content is where. What is not said is where it was at first.
export class Places {
  readonly #by = { home: new Map<Key, Stretch[]>(), place: new Map<Key, Stretch[]>() };

  get isEmpty(): boolean {
    return !this.#by.home.size;
  }

  // The rows in which there is something else than in the beginning.
  rows(): Iterable<Key> {
    return this.#by.place.keys();
  }

  placeOf(home: Cell): Cell {
    return this.isEmpty ? home : this.look('home', home, 1).cell;
  }

  homeOf(place: Cell): Cell {
    return this.isEmpty ? place : this.look('place', place, 1).cell;
  }

  // The same for `length` cells beside each other: where the first ones are, as far as they are together.
  look(side: Side, cell: Cell, length: number): { readonly cell: Cell; readonly length: number } {
    const [row, [client, counter]] = cell;
    let most = length;
    for (const stretch of this.#by[side].get(keyOf(row)) ?? []) {
      const [, [whose, first]] = stretch[side], offset = counter - first;
      if (whose !== client) continue;
      if (offset >= 0 && offset < stretch.length) return { cell: along(stretch[other[side]], offset), length: Math.min(length, stretch.length - offset) };
      if (offset < 0) most = Math.min(most, -offset);
    }
    return { cell, length: most };
  }

  // Exchanges what is in some cells beside each other with what is in others.
  swap(a: Cell, b: Cell, length: number): void {
    for (let done = 0; done < length; ) {
      const from = along(a, done), to = along(b, done);
      const first = this.look('place', from, length - done), second = this.look('place', to, first.length), count = second.length;
      this.#cut(from, count);
      this.#cut(to, count);
      this.#add({ home: first.cell, place: to, length: count });
      this.#add({ home: second.cell, place: from, length: count });
      done += count;
    }
  }

  #cut(place: Cell, length: number): void {
    const [row, [client, counter]] = place, end = counter + length;
    for (const stretch of [...this.#by.place.get(keyOf(row)) ?? []]) {
      const [, [whose, first]] = stretch.place, last = first + stretch.length;
      if (whose !== client || first >= end || last <= counter) continue;
      this.#remove('home', stretch);
      this.#remove('place', stretch);
      if (first < counter) this.#add({ ...stretch, length: counter - first });
      if (last > end) this.#add({ home: along(stretch.home, end - first), place: along(stretch.place, end - first), length: last - end });
    }
  }

  #remove(side: Side, stretch: Stretch): void {
    const key = keyOf(stretch[side][0]), all = this.#by[side].get(key)!;
    if (all.length === 1) this.#by[side].delete(key);
    else all.splice(all.indexOf(stretch), 1);
  }

  #add(stretch: Stretch): void {
    if (distance(stretch.home, stretch.place) === 0) return;
    for (const side of ['home', 'place'] as const) {
      const key = keyOf(stretch[side][0]), all = this.#by[side].get(key);
      if (all) all.push(stretch);
      else this.#by[side].set(key, [stretch]);
    }
  }
}

interface Done extends Entry {
  readonly value: CarryOp;
  swaps?: (readonly [a: Cell, b: Cell, length: number])[]; // while it is in force
}

// All that has been carried in a sheet, one after the other, which is the same order for everybody.
export class Carries {
  readonly #all: Done[] = [];
  #current = 0;                            // so many of them have been done
  readonly #now = new Places();
  #since = new Places();                   // from where the contents are in the document to where they are now

  get now(): Places {
    this.#catchUp();
    return this.#now;
  }

  add(by: Applied, id: Id, value: CarryOp): void {
    const entry: Done = { by, id, value };
    addEntry(this.#all, entry);
    const at = this.#all.lastIndexOf(entry);
    if (at >= this.#current) return;
    this.#current++; // it stands among them now, though nothing has come of it yet
    this.#backTo(at);
  }

  // It has been undone or done again.
  settle(op: CarryOp): void {
    this.#backTo(this.#all.findIndex(({ value }) => value === op));
  }

  // Where in the document something is at the moment.
  shownAt(home: Cell): Cell {
    this.#catchUp();
    return this.#since.homeOf(this.#now.placeOf(home));
  }

  // Where what is in the document is to go. From then on it is there.
  take(): Places | undefined {
    this.#catchUp();
    const since = this.#since;
    if (since.isEmpty) return undefined;
    this.#since = new Places();
    return since;
  }

  #catchUp(): void {
    for (; this.#current < this.#all.length; this.#current++) this.#do(this.#all[this.#current]!);
  }

  #do(entry: Done): void {
    if (entry.by!.off) return;
    entry.swaps = [];
    for (const { home, place, length } of stretchesOf(entry.value.carry)) {
      for (let done = 0; done < length; ) {
        const to = along(place, done), { cell: from, length: together } = this.#now.look('home', along(home, done), length - done);
        const apart = distance(from, to), count = Math.min(together, apart || together);
        if (apart) {
          this.#swap(from, to, count);
          entry.swaps.push([from, to, count]);
        }
        done += count;
      }
    }
  }

  #backTo(index: number): void {
    for (; this.#current > index; this.#current--) {
      const entry = this.#all[this.#current - 1]!;
      for (const swap of entry.swaps?.reverse() ?? []) this.#swap(...swap);
      delete entry.swaps;
    }
  }

  #swap(a: Cell, b: Cell, length: number): void {
    this.#now.swap(a, b, length);
    this.#since.swap(a, b, length);
  }
}

const start = ([client, counter]: IdRange, by = 0): Id => [client, counter + by];

function* stretchesOf(carry: CarryOp['carry']): Generator<Stretch> {
  for (const [rows, columns, toRows, toColumns] of carry) {
    for (let i = 0; i < rows[2]; i++) {
      yield { home: [start(rows, i), start(columns)], place: [start(toRows, i), start(toColumns)], length: columns[2] };
    }
  }
}

// Where each content that was carried is now.
export function* cellsOf(carry: CarryOp['carry'], now: Places): Generator<{ readonly home: Cell; readonly place: Cell }> {
  for (const { home, length } of stretchesOf(carry)) for (let i = 0; i < length; i++) yield { home: along(home, i), place: now.placeOf(along(home, i)) };
}

// ---- what somebody has carried, for others ----

// Rows beside each other with the same columns become one.
export function together(all: Iterable<Stretch>): CarryOp['carry'] {
  const result: { readonly rows: [number, number, number]; readonly columns: IdRange; readonly toRows: IdRange; readonly toColumns: IdRange }[] = [];
  for (const { home, place, length } of all) {
    const last = result.at(-1);
    const goesOn = last && last.columns[2] === length && isSame(start(last.columns), home[1]) && isSame(start(last.toColumns), place[1]) &&
      isSame(start(last.rows, last.rows[2]), home[0]) && isSame(start(last.toRows, last.rows[2]), place[0]);
    if (goesOn) last.rows[2]++;
    else result.push({ rows: [...home[0], 1], columns: [...home[1], length], toRows: [...place[0], 1], toColumns: [...place[1], length] });
  }
  return result.map(({ rows, columns, toRows, toColumns }) => [rows, columns, [toRows[0], toRows[1], rows[2]], toColumns]);
}
