// Two sides have worked on a workbook without hearing of each other, for days perhaps, and are together again. Every value has
// found its cell, and yet it is not always what a person would call right:
//
// - Both have gone on with the same list, and written their next entries into the first empty rows below it, which are the same
//   rows. The later of two values counts, so of one side's entries nothing would be left, or half of one would stand beside half
//   of another.
// - Both have deleted rows, and one has sorted them before. A row is deleted together with what is in it. So two that meant the
//   same row, with something else in it for each, delete one row for two entries; or for one entry two rows, and with them one
//   that nobody meant.
// - Both have moved the same entry. It is in one place, and the row that was made for it in the other is empty.
//
// Whoever comes back puts that right, with a change like any other: all see it, and it can be undone.
import type { Op, Path } from '../../core/document/op.ts';
import type { ObjectId } from '../../core/edit/change.ts';
import type { Applied } from '../../core/edit/history.ts';
import type { CellPlace } from '../../core/edit/grids.ts';
import type { Side, SideOf } from '../../core/edit/reuniting.ts';
import { BASE, type Id } from '../../core/edit/sequence.ts';
import type { Entry } from '../../core/edit/state.ts';
import { equal } from '../../core/equal.ts';
import { MAX_ROWS, WHOLE_SHEET, type Grid, type GridEdit } from '../grid.ts';
import type { Cell, Sheet } from '../model.ts';
import { parseRange, rangeName } from '../refs.ts';
import type { CellId } from './carried.ts';
import { cellOf, hasContent, type CellRegister, type SheetGrids } from './cells.ts';
import { Carries, keyOf, rowsOf, type Key } from './places.ts';
import type { CellChange } from './selection.ts';

export interface Whole {
  readonly grids: SheetGrids;
  readonly sideOf: SideOf;
  sheet(grid: ObjectId): { readonly path: Path; readonly sheet: Sheet } | undefined; // as it is now
  at(grid: ObjectId, what: 'rows' | 'columns', id: Id): { readonly index: number; readonly isThere: boolean }; // or where it would be
  isDeleted(grid: ObjectId, row: Id, side: (by: Applied) => boolean): boolean; // by those of whom that is so
  idAt(grid: ObjectId, place: CellPlace): CellId;
  moved(grid: ObjectId, cell: Cell, from: CellId, to: CellPlace): Cell; // as it reads in another one now
}

// What has to be done, one after the other: each looks at what has become of it.
export function* reuniting(whole: Whole): Generator<Op> {
  for (const grid of [...whole.grids.changed()]) {
    const found = whole.sheet(grid);
    if (!found) continue;
    const homes = new Homes(whole, grid), edits = function* (): Generator<GridEdit> {
      yield* takingAway(whole, grid, homes);
      yield* bringingBack(whole, grid, homes);
    };
    for (const edit of edits()) yield { path: [...found.path, 'grid'], edit };
    yield* makingRoom(whole, grid, homes);
  }
}

// ---- what each side has written, and deleted ----

class Homes {
  readonly #whole: Whole;
  readonly #grid: ObjectId;
  readonly #written: ReadonlyMap<Key, ReadonlyMap<Key, CellRegister>>; // of the cells in which somebody has, by row and column
  readonly #deleted = new Map<Key, { readonly column: Id; readonly length: number; readonly side: Side }[]>();
  readonly #without = new Map<Side, Carries>(); // where everything was, but for what one side has carried

  constructor(whole: Whole, grid: ObjectId) {
    [this.#whole, this.#grid, this.#written] = [whole, grid, whole.grids.registers(grid)];
    for (const { by, op } of whole.grids.carries(grid).all()) {
      for (const { home: [row, column], length } of op.goes ? rowsOf(op.carry) : []) {
        const all = this.#deleted.get(keyOf(row)), one = { column, length, side: whole.sideOf(by) };
        if (all) all.push(one);
        else this.#deleted.set(keyOf(row), [one]);
      }
    }
  }

  // Who has deleted a row with this in it. That does not count if they have seen it all the same, since somebody among them had taken
  // it elsewhere just then, and may have gone on with it.
  deletedBy(home: CellId): Side[] {
    const [row, [client, counter]] = home, all = this.#deleted.get(keyOf(row)) ?? [];
    return all.flatMap(({ column: [whose, first], length, side }) =>
      (whose === client && counter >= first && counter < first + length && !this.#isSeenBy(side, home) ? side : []));
  }

  #isSeenBy(side: Side, home: CellId): boolean {
    const other = side === 'theirs' ? 'mine' : 'theirs', isMeant = (by: Applied): boolean => this.#whole.sideOf(by) !== other;
    let carries = this.#without.get(other);
    if (!carries) {
      this.#without.set(other, (carries = new Carries()));
      for (const { by, id, op } of this.#whole.grids.carries(this.#grid).all()) if (isMeant(by)) carries.add(by, id, op);
    }
    return !this.#whole.isDeleted(this.#grid, carries.now.placeOf(home)[0], isMeant);
  }

  last(entries: readonly Entry[] | undefined, isMeant: (side: Side) => boolean): unknown {
    return entries?.findLast(({ by }) => !by?.off && isMeant(this.#whole.sideOf(by)))?.value;
  }

  // What would be in a cell without one side.
  without({ parts }: CellRegister, whose: Side): Cell | undefined {
    return cellOf(Object.fromEntries(Array.from(parts, ([part, entries]) => [part, this.last(entries, (side) => side !== whose)])));
  }

  // What is to be there of something that is in a cell: all of it, nothing if somebody has deleted it, or what one side has
  // written into the empty cell where the other one has deleted something else.
  living(home: CellId, cell: Cell): Cell | undefined {
    const [side, ...others] = this.deletedBy(home);
    if (!side) return cell;
    const state = this.stateOf(home), wrote = (whose: Side): boolean => state !== undefined && this.wrote(state.parts, whose);
    const isOnly = side !== 'known' && others.every((one) => one === side), isTwice = wrote('mine') && wrote('theirs') && !wrote('known');
    return isOnly && isTwice ? this.without(state!, side) : undefined;
  }

  wrote(parts: CellRegister['parts'], whose: Side): boolean {
    return this.last(parts.get('content'), (side) => side === whose) !== undefined;
  }

  stateOf([row, column]: CellId): CellRegister | undefined {
    return this.#written.get(keyOf(row))?.get(keyOf(column));
  }

  rowOf([row]: CellId): CellRegister[] {
    return [...this.#written.get(keyOf(row))?.values() ?? []];
  }

  rows(): CellRegister[][] {
    return Array.from(this.#written.values(), (cells) => [...cells.values()]);
  }

  // Whether both sides have put something into these cells of a row, which were empty, and not the same.
  isCrowded(states: readonly CellRegister[]): boolean {
    // There is what was there in the beginning, and then something of each side. That is not so in most of 200,000 cells.
    if (!states.some(({ parts }) => (parts.get('content')?.length ?? 0) > 2)) return false;
    const contents = states.map(({ parts }) => (['known', 'mine', 'theirs'] as const)
      .map((whose) => this.last(parts.get('content'), (side) => side === whose)));
    return !contents.some(([known]) => known) && contents.some(([, mine, theirs]) => mine && theirs && !equal(mine, theirs));
  }

  get grid(): Grid {
    return this.#whole.sheet(this.#grid)!.sheet.grid;
  }

  // The contents of a row that is there.
  inRow(row: number): { readonly home: CellId; readonly cell: Cell }[] {
    const { now } = this.#whole.grids.carries(this.#grid);
    return Array.from(this.grid.cells({ ...WHOLE_SHEET, top: row, bottom: row })).filter(([, , cell]) => hasContent(cell))
      .map(([, column, cell]) => ({ home: now.homeOf(this.#whole.idAt(this.#grid, { row, column })), cell }));
  }
}

// ---- rows that are there and should not be ----

// Those with what somebody has deleted, and those that were made for something that is elsewhere now.
function* takingAway({ grids, sideOf, at }: Whole, grid: ObjectId, homes: Homes): Generator<GridEdit> {
  const carries = grids.carries(grid), rows = new Map<Key, { readonly row: Id; readonly isMade: boolean }>();
  const columns = Array.from({ length: (homes.grid.used?.right ?? -1) + 1 }, (_, column) => column);
  for (const { by, op } of carries.all()) for (const { home, place, length } of rowsOf(op.carry)) {
    const [row, [client, first]] = home;
    if (!op.goes) {
      const isFilled = (): boolean => columns.some((i) => i < length && grids.contentOf(grid, [row, [client, first + i]]));
      if (sideOf(by) !== 'known' && place[0][0] !== BASE && isFilled()) rows.set(keyOf(place[0]), { row: place[0], isMade: true });
      continue;
    }
    for (let done = 0, count: number; done < length; done += count) {
      const { cell: [now], length: some } = carries.now.look('home', [row, [client, first + done]], length - done), key = keyOf(now);
      if (!rows.has(key)) rows.set(key, { row: now, isMade: false });
      count = some;
    }
  }
  for (const { row, isMade } of rows.values()) {
    const { index, isThere } = at(grid, 'rows', row), here = isThere ? homes.inRow(index) : [];
    const isNothing = here.length ? here.every(({ home, cell }) => !homes.living(home, cell)) : isThere && isMade;
    if (isNothing) yield { delete: 'rows', at: index, count: 1 };
  }
}

// ---- and those that are missing ----

function* bringingBack({ grids, at, moved }: Whole, grid: ObjectId, homes: Homes): Generator<GridEdit> {
  const carries = grids.carries(grid), rows = new Map<Key, { readonly row: Id; readonly cells: [home: CellId, column: Id, cell: Cell][] }>();
  for (const [[row, column], cell] of grids.waiting(grid)) {
    if (!hasContent(cell) || at(grid, 'rows', row).isThere || !at(grid, 'columns', column).isThere) continue;
    const home = carries.now.homeOf([row, column]), living = homes.living(home, cell);
    if (!living) continue;
    const key = keyOf(row), known = rows.get(key);
    if (known) known.cells.push([home, column, living]);
    else rows.set(key, { row: carries.stood([row, column]), cells: [[home, column, living]] });
  }
  for (const { row, cells } of rows.values()) {
    // Both have written in it: then there are two of them.
    const isTwice = homes.isCrowded(cells.flatMap(([home]) => homes.stateOf(home) ?? [])) && !cells.some(([home]) => homes.deletedBy(home).length);
    const { index } = at(grid, 'rows', row);
    yield { insert: 'rows', at: index, count: isTwice ? 2 : 1 };
    yield { cells: cells.flatMap(([home, column, cell]) => {
      const state = homes.stateOf(home), versions = isTwice && state ? [homes.without(state, 'mine'), homes.without(state, 'theirs')] : [cell];
      return versions.flatMap((cell, i): CellChange[] => {
        const place = { row: index + i, column: at(grid, 'columns', column).index };
        return cell ? [[place.row, place.column, moved(grid, cell, home, place)]] : [];
      });
    }) };
  }
}

// ---- rows in which both have written ----

interface Written {
  readonly home: CellId;
  readonly place: CellPlace;
  readonly mine: Cell | undefined;         // what would be there without the others
  readonly theirs: Cell | undefined;       // and without me
}
interface Crowded { readonly row: number; readonly cells: readonly Written[]; readonly gone: Side | undefined }

// Rows that were empty until somebody wrote in them. What it was that they wrote is still together, and nothing else is there.
class Entries {
  readonly #whole: Whole;
  readonly #grid: ObjectId;
  readonly #homes: Homes;

  constructor(whole: Whole, grid: ObjectId, homes: Homes) {
    [this.#whole, this.#grid, this.#homes] = [whole, grid, homes];
  }

  // Those in which both sides have written, and not the same.
  crowded(): Crowded[] {
    const all = this.#homes.rows().flatMap((states) => (this.#homes.isCrowded(states) ? this.#entryOf(states) ?? [] : []));
    return all.sort((a, b) => a.row - b.row);
  }

  // Whether what is in a row has been begun by the others.
  isTheirs(row: number): boolean {
    const [first] = this.#homes.inRow(row), states = first && this.#homes.rowOf(first.home);
    return states !== undefined && states.some(({ parts }) => this.#homes.wrote(parts, 'theirs')) && this.#entryOf(states)?.row === row;
  }

  #entryOf(states: readonly CellRegister[]): Crowded | undefined {
    const homes = this.#homes, cells = states.some(({ parts }) => homes.wrote(parts, 'known')) ? [] : states.flatMap((state): Written[] => {
      const home: CellId = [state.row, state.column], place = this.#whole.grids.placeOf(this.#grid, ...home);
      return place ? [{ home, place, mine: homes.without(state, 'theirs'), theirs: homes.without(state, 'mine') }] : [];
    });
    const row = cells[0]?.place.row;
    // What nobody has touched was there before.
    if (row === undefined || cells.some(({ place }) => place.row !== row) || homes.inRow(row).some(({ home }) => !homes.stateOf(home))) return undefined;
    return { row, cells, gone: cells.flatMap(({ home }) => homes.deletedBy(home))[0] };
  }
}

function* makingRoom(whole: Whole, grid: ObjectId, homes: Homes): Generator<Op> {
  const entries = new Entries(whole, grid, homes), crowded = entries.crowded(), blocks: Crowded[][] = [], { path } = whole.sheet(grid)!;
  const put = (place: CellPlace, home: CellId, cell: Cell | undefined): CellChange =>
    [place.row, place.column, cell ? whole.moved(grid, cell, home, place) : null];
  // One side has deleted the row meanwhile, and for the other there was something else in it.
  const single = crowded.flatMap(({ cells, gone }) =>
    (gone ? cells : []).map(({ home, place, mine, theirs }) => put(place, home, gone === 'mine' ? theirs : mine)));
  if (single.length) yield { path: [...path, 'grid'], edit: { cells: single } satisfies GridEdit };
  for (const one of crowded.filter(({ gone }) => !gone)) {
    if (blocks.at(-1)?.at(-1)?.row === one.row - 1) blocks.at(-1)!.push(one);
    else blocks.push([one]);
  }
  // From the last one on, so that the others stay where they are.
  for (const block of blocks.reverse()) {
    const first = block[0]!.row, { length: count } = block;
    let end = first + count;
    while (entries.isTheirs(end)) end++;   // they went on, and what they wrote stays together
    if (end + count > MAX_ROWS) continue;
    yield { path: [...path, 'grid'], edit: { insert: 'rows', at: end, count } satisfies GridEdit };
    const cells = block.flatMap(({ cells }, i) => cells.flatMap(({ home, place, mine, theirs }) =>
      [put(place, home, theirs), ...(mine ? [put({ row: end + i, column: place.column }, home, mine)] : [])]));
    yield { path: [...path, 'grid'], edit: { cells } satisfies GridEdit };
    // A table that has grown with them has them all.
    for (const [i, table] of (whole.sheet(grid)!.sheet.tables ?? []).entries()) {
      const range = table.totals ? undefined : parseRange(table.range);
      const hasGrown = range && range.top < first && range.bottom >= first && range.bottom < end + count;
      if (hasGrown) yield { path: [...path, 'tables', i, 'range'], set: rangeName({ ...range, bottom: end + count - 1 }) };
    }
  }
}
