// Where the contents of the cells of a shared sheet are. What is in a cell is known by where it was at first, its home, and goes
// elsewhere when somebody sorts or moves rows. So what others are entering in a row meanwhile goes along with it, and nothing
// has to be written anew. Whoever sorts says which contents are to be where; whatever was there and is not spoken of goes to where
// they came from. So nothing is ever lost or there twice, whatever several people sort at the same time.
import type { CarryOp } from '../../core/edit/change.ts';
import type { Applied } from '../../core/edit/history.ts';
import { BASE, type Id, type IdRange } from '../../core/edit/sequence.ts';
import { isLater } from '../../core/edit/state.ts';
import { isSameCell, type CellId } from './carried.ts';

export type Key = number | string;         // of a row or column: its index in the beginning, or 'client.counter'

export const keyOf = ([client, counter]: Id): Key => (client === BASE ? counter : `${client}.${counter}`);
export const idOf = (key: Key): Id => (typeof key === 'number' ? [BASE, key] : (key.split('.').map(Number) as unknown as Id));

// Cells beside each other in a row, by the first of them.
export interface Stretch {
  readonly home: CellId;
  readonly place: CellId;
  readonly length: number;
}
type Moved = readonly [from: CellId, to: CellId, length: number];
type Side = 'home' | 'place';
const other = { home: 'place', place: 'home' } as const;

const along = ([row, [client, counter]]: CellId, by: number): CellId => [row, [client, counter + by]];
const isSame = (a: Id, b: Id): boolean => a[0] === b[0] && a[1] === b[1];
// How far one is from the other, if they are in the same row and of the same columns.
const distance = ([row, [client, counter]]: CellId, [otherRow, [otherClient, otherCounter]]: CellId): number =>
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

  // Of some rows, those of which something is, or in which there is something, that was elsewhere: which they are, from the first on.
  changedIn(side: Side, [client, first, length]: IdRange): number[] {
    const all = this.#by[side], found: number[] = [];
    if (length <= all.size) {
      for (let i = 0; i < length; i++) if (all.has(keyOf([client, first + i]))) found.push(i);
      return found;
    }
    for (const key of all.keys()) {
      const [whose, counter] = idOf(key), i = counter - first;
      if (whose === client && i >= 0 && i < length) found.push(i);
    }
    return found.sort((a, b) => a - b);
  }

  placeOf(home: CellId): CellId {
    return this.isEmpty ? home : this.look('home', home, 1).cell;
  }

  homeOf(place: CellId): CellId {
    return this.isEmpty ? place : this.look('place', place, 1).cell;
  }

  // The same for `length` cells beside each other: where the first ones are, as far as they are together.
  look(side: Side, cell: CellId, length: number): { readonly cell: CellId; readonly length: number } {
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

  // What is in some cells beside each other now, by its homes, and other cells where that is to go.
  *stretches(cell: CellId, to: CellId, length: number): Generator<Stretch> {
    for (let done = 0; done < length; ) {
      const { cell: home, length: count } = this.look('place', along(cell, done), length - done);
      yield { home, place: along(to, done), length: count };
      done += count;
    }
  }

  // All moves at once: what some cells hold goes to the others, and each cell that something leaves is one that something comes to.
  move(moves: readonly Moved[]): void {
    const all = moves.flatMap((one) => [...this.stretches(...one)]);
    for (const [from, , length] of moves) this.#cut(from, length);
    for (const one of all) this.#add(one);
  }

  #cut(place: CellId, length: number): void {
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

  // Together with those that it goes on from.
  #add(stretch: Stretch): void {
    if (isSameCell(stretch.home, stretch.place)) return;
    for (const one of this.#by.home.get(keyOf(stretch.home[0])) ?? []) {
      const [first, second] = one.home[1][1] < stretch.home[1][1] ? [one, stretch] : [stretch, one], { length } = first;
      if (!isSameCell(along(first.home, length), second.home) || !isSameCell(along(first.place, length), second.place)) continue;
      this.#remove('home', one);
      this.#remove('place', one);
      return this.#add({ ...first, length: length + second.length });
    }
    for (const side of ['home', 'place'] as const) {
      const key = keyOf(stretch[side][0]), all = this.#by[side].get(key);
      if (all) all.push(stretch);
      else this.#by[side].set(key, [stretch]);
    }
  }
}

interface Done {
  readonly id: Id;
  readonly by: Applied;
  readonly op: CarryOp;
  moves?: (readonly Moved[])[];            // while it is in force
}
const turnOf = ({ op: { goes } }: Done): number => (goes === 'something' ? 2 : goes ? 1 : 0);
const comesAfter = (a: Done, b: Done): boolean => (turnOf(a) === turnOf(b) ? isLater(a, b) : turnOf(a) > turnOf(b));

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

  add(by: Applied, id: Id, op: CarryOp): void {
    const one: Done = { by, id, op }, at = this.#all.findLastIndex((other) => !comesAfter(other, one)) + 1;
    this.#all.splice(at, 0, one);
    if (at >= this.#current) return;
    this.#current++; // it stands among them now, though nothing has come of it yet
    this.#backTo(at);
  }

  // It has been undone or done again.
  settle(op: CarryOp): void {
    this.#backTo(this.#all.findIndex((one) => one.op === op));
  }

  // What has been carried, as far as it has not been undone.
  *all(): Generator<{ readonly by: Applied; readonly id: Id; readonly op: CarryOp }> {
    for (const one of this.#all) if (!one.by.off) yield one;
  }

  // Where in the document something is at the moment. That does not change before `take`, whatever has been carried since: what is
  // exchanged is so in both. So nothing has to be done for it, and thousands of changes among sorted rows are taken in at once.
  shownAt(home: CellId): CellId {
    return this.#since.homeOf(this.#now.placeOf(home));
  }

  // The row in which something would be that is in a cell now, if nobody had deleted any.
  stood(cell: CellId): Id {
    this.#catchUp();
    const [, [client, counter]] = cell, isIn = ([row, [whose, first]]: CellId, length: number): boolean =>
      isSame(row, at) && whose === client && counter >= first && counter < first + length;
    let [at] = cell;
    for (let i = this.#all.length - 1; this.#all[i]?.op.goes; i--) {
      for (const moves of this.#all[i]!.moves?.toReversed() ?? []) at = moves.find(([, to, length]) => isIn(to, length))?.[0][0] ?? at;
    }
    return at;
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
    if (entry.by.off) return;
    entry.moves = [];
    for (const { home, place, length } of stretchesOf(entry.op.carry, this.#now)) {
      for (let done = 0; done < length; ) {
        const to = along(place, done), { cell: from, length: count } = this.#now.look('home', along(home, done), length - done);
        if (!isSameCell(from, to)) {
          const moves = exchange(from, to, count);
          this.#move(moves);
          entry.moves.push(moves);
        }
        done += count;
      }
    }
  }

  #backTo(index: number): void {
    for (; this.#current > index; this.#current--) {
      const entry = this.#all[this.#current - 1]!;
      for (const moves of entry.moves?.reverse() ?? []) this.#move(moves.map(([from, to, length]) => [to, from, length]));
      delete entry.moves;
    }
  }

  #move(moves: readonly Moved[]): void {
    this.#now.move(moves);
    this.#since.move(moves);
  }
}

// What is in some cells beside each other goes to others, and what is there to where that came from. If they overlap, for something
// goes on by less than its own length, that is all as if one cell after the other had been exchanged for itself.
export function exchange(from: CellId, to: CellId, length: number): readonly Moved[] {
  const apart = distance(from, to), rest = length % apart;
  if (apart >= length) return [[from, to, length], [to, from, length]];
  const isOn = to[1][1] > from[1][1];
  const others: readonly Moved[] = isOn
    ? [[along(from, length), along(from, rest), apart - rest], [along(from, length + apart - rest), from, rest]]
    : [[along(to, rest), along(to, length), apart - rest], [to, along(to, length + apart - rest), rest]];
  return [[from, to, length], ...others.filter(([, , count]) => count > 0)];
}

const start = ([client, counter]: IdRange, by = 0): Id => [client, counter + by];

// So many rows are gone through one by one. Of what is to be where it was at first those are not, of which nothing is elsewhere.
export const rowsCarried = (carry: CarryOp['carry']): number => carry.reduce((sum, [rows, columns, toRows, toColumns]) =>
  sum + (isSameCell([start(rows), start(columns)], [start(toRows), start(toColumns)]) ? 0 : rows[2]), 0);

// What is to be where it was at first is there, but for that of rows of which something is elsewhere.
function* stretchesOf(carry: CarryOp['carry'], now?: Places): Generator<Stretch> {
  for (const [rows, columns, toRows, toColumns] of carry) {
    const isHere = now && isSameCell([start(rows), start(columns)], [start(toRows), start(toColumns)]);
    for (const i of isHere ? now.changedIn('home', rows) : Array(rows[2]).keys()) {
      yield { home: [start(rows, i), start(columns)], place: [start(toRows, i), start(toColumns)], length: columns[2] };
    }
  }
}

// Row by row, which contents were carried to where.
export const rowsOf = (carry: CarryOp['carry']): Generator<Stretch> => stretchesOf(carry);

// Where all that was carried is now, as far as it is together.
export function* placesNow(carry: CarryOp['carry'], now: Places): Generator<Stretch> {
  for (const { home, length } of stretchesOf(carry)) {
    for (let done = 0; done < length; ) {
      const { cell: place, length: count } = now.look('home', along(home, done), length - done);
      yield { home: along(home, done), place, length: count };
      done += count;
    }
  }
}

// ---- what somebody has carried, for others ----

// Rows beside each other with the same columns become one. `rows`: so many of them are together already.
export function together(all: Iterable<Stretch & { readonly rows?: number }>): CarryOp['carry'] {
  const result: { readonly rows: [number, number, number]; readonly columns: IdRange; readonly toRows: IdRange; readonly toColumns: IdRange }[] = [];
  for (const { home, place, length, rows = 1 } of all) {
    const last = result.at(-1);
    const goesOn = last && last.columns[2] === length && isSame(start(last.columns), home[1]) && isSame(start(last.toColumns), place[1]) &&
      isSame(start(last.rows, last.rows[2]), home[0]) && isSame(start(last.toRows, last.rows[2]), place[0]);
    if (goesOn) last.rows[2] += rows;
    else result.push({ rows: [...home[0], rows], columns: [...home[1], length], toRows: [...place[0], rows], toColumns: [...place[1], length] });
  }
  return result.map(({ rows, columns, toRows, toColumns }) => [rows, columns, [toRows[0], toRows[1], rows[2]], toColumns]);
}
