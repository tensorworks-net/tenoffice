// Two sides have worked on a workbook without hearing of each other, for days perhaps, and are together again. Every value has found its cell,
// and yet it is not always what a person would call right:
//
// - Both have gone on with the same list, and written their next entries into the first empty rows below it, which are the same rows. The later
//   of two values counts, so of one side's entries nothing would be left, or half of one would stand beside half of another.
// - Both have deleted rows, and one has sorted them before. A row is deleted together with what is in it. So two that meant the same row, with
//   something else in it for each, delete one row for two entries; or for one entry two rows, and with them one that nobody meant.
// - Both have moved the same entry. It is in one place, and the row that was made for it in the other is empty.
//
// Whoever comes back puts that right, with a change like any other: all see it, and it can be undone.
import type { Op, Path } from '../../core/document/op.ts';
import type { ObjectId } from '../../core/edit/change.ts';
import type { CellPlace, CellState } from '../../core/edit/grids.ts';
import type { Side, SideOf } from '../../core/edit/reuniting.ts';
import { BASE, type Id } from '../../core/edit/sequence.ts';
import type { Entry } from '../../core/edit/state.ts';
import { equal } from '../../core/equal.ts';
import { isEmpty } from '../../core/text/text.ts';
import { MAX_ROWS, WHOLE_SHEET, type Grid, type GridEdit } from '../grid.ts';
import type { Cell, Sheet } from '../model.ts';
import { parseRange, rangeName } from '../refs.ts';
import type { CellId } from './carried.ts';
import { cellOf, type SheetGrids } from './cells.ts';
import { keyOf, rowsOf, type Key } from './places.ts';
import type { CellChange } from './selection.ts';

export interface Whole {
  readonly grids: SheetGrids;
  readonly sideOf: SideOf;
  sheet(grid: ObjectId): { readonly path: Path; readonly sheet: Sheet } | undefined; // as it is now
  at(grid: ObjectId, what: 'rows' | 'columns', id: Id): { readonly index: number; readonly isThere: boolean }; // or where it would be
  idAt(grid: ObjectId, place: CellPlace): CellId;
  moved(grid: ObjectId, cell: Cell, from: CellId, to: CellPlace): Cell; // as it reads in another one now
}

// What has to be done, one after the other: each looks at what has become of it.
export function* reuniting(whole: Whole): Generator<Op> {
  const written = Map.groupBy(whole.grids.cells(), ({ grid }) => grid);
  for (const grid of [...whole.grids.changed()]) {
    const found = whole.sheet(grid);
    if (!found) continue;
    const homes = new Homes(whole, grid, written.get(grid) ?? []), edits = function* (): Generator<GridEdit> {
      yield* takingAway(whole, grid, homes);
      yield* bringingBack(whole, grid, homes);
    };
    for (const edit of edits()) yield { path: [...found.path, 'grid'], edit };
    yield* makingRoom(whole, grid, homes);
  }
}

// ---- what each side has written, and deleted ----

const hasContent = ({ format: _, ...content }: Cell): boolean => !isEmpty(content);

class Homes {
  readonly states: readonly CellState[];   // of the cells in which somebody has written
  readonly #whole: Whole;
  readonly #grid: ObjectId;
  readonly #byName: ReadonlyMap<string, CellState>;
  readonly #deleted = new Map<Key, { readonly column: Id; readonly length: number; readonly side: Side }[]>();

  constructor(whole: Whole, grid: ObjectId, states: readonly CellState[]) {
    [this.#whole, this.#grid, this.states] = [whole, grid, states];
    this.#byName = new Map(states.map((state) => [[...state.row, ...state.column].join('.'), state]));
    for (const { by, op } of whole.grids.carries(grid).all()) {
      for (const { home: [row, column], length } of op.goes ? rowsOf(op.carry) : []) {
        const all = this.#deleted.get(keyOf(row)), one = { column, length, side: whole.sideOf(by) };
        if (all) all.push(one);
        else this.#deleted.set(keyOf(row), [one]);
      }
    }
  }

  // Who has deleted a row with this in it.
  deletedBy([row, [client, counter]]: CellId): Side[] {
    const all = this.#deleted.get(keyOf(row)) ?? [];
    return all.flatMap(({ column: [whose, first], length, side }) => (whose === client && counter >= first && counter < first + length ? side : []));
  }

  last(entries: readonly Entry[] | undefined, isMeant: (side: Side) => boolean): unknown {
    return entries?.findLast(({ by }) => !by?.off && isMeant(this.#whole.sideOf(by)))?.value;
  }

  // What would be in a cell without one side.
  without({ parts }: CellState, whose: Side): Cell | undefined {
    return cellOf(Object.fromEntries(Array.from(parts, ([part, entries]) => [part, this.last(entries, (side) => side !== whose)])));
  }

  // What is to be there of something that is in a cell: all of it, nothing if somebody has deleted it, or what one side has written into the
  // empty cell where the other one has deleted something else.
  living(home: CellId, cell: Cell): Cell | undefined {
    const [side, ...others] = this.deletedBy(home);
    if (!side) return cell;
    const state = this.stateOf(home), entries = state?.parts.get('content');
    const wrote = (whose: Side): boolean => this.last(entries, (one) => one === whose) !== undefined;
    const isOther = side !== 'known' && others.every((one) => one === side) && !wrote('known') && wrote(side) && wrote(side === 'mine' ? 'theirs' : 'mine');
    return isOther ? this.without(state!, side) : undefined;
  }

  stateOf([row, column]: CellId): CellState | undefined {
    return this.#byName.get([...row, ...column].join('.'));
  }

  // Whether both sides have put something into these cells of a row, which were empty, and not the same.
  isCrowded(states: readonly CellState[]): boolean {
    const contents = states.map(({ parts }) => (['known', 'mine', 'theirs'] as const).map((whose) => this.last(parts.get('content'), (side) => side === whose)));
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
      const isMade = sideOf(by) !== 'known' && place[0][0] !== BASE && columns.some((i) => i < length && grids.contentOf(grid, [row, [client, first + i]]));
      if (isMade) rows.set(keyOf(place[0]), { row: place[0], isMade });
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
  const carries = grids.carries(grid), { now } = carries, rows = new Map<Key, { readonly row: Id; readonly cells: (readonly [home: CellId, column: Id, cell: Cell])[] }>();
  for (const [[row, column], cell] of grids.waiting(grid)) {
    const home = now.homeOf([row, column]), living = hasContent(cell) && !at(grid, 'rows', row).isThere && at(grid, 'columns', column).isThere ? homes.living(home, cell) : undefined;
    if (!living) continue;
    const key = keyOf(row), known = rows.get(key);
    if (known) known.cells.push([home, column, living]);
    else rows.set(key, { row: carries.stood([row, column]), cells: [[home, column, living]] });
  }
  for (const { row, cells } of rows.values()) {
    // Both have written in it: then there are two of them.
    const states = cells.flatMap(([home]) => homes.stateOf(home) ?? []), isTwice = homes.isCrowded(states) && !cells.some(([home]) => homes.deletedBy(home).length);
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

// Those that were empty and in which both sides have put different things into the same cell, in order, and all that the others have begun.
function crowdedIn({ grids }: Whole, grid: ObjectId, homes: Homes): { readonly crowded: readonly Crowded[]; readonly begun: ReadonlySet<number> } {
  const crowded: Crowded[] = [], begun = new Set<number>();
  for (const all of Map.groupBy(homes.states, ({ row }) => keyOf(row)).values()) {
    const wrote = (whose: Side): boolean => all.some(({ parts }) => homes.last(parts.get('content'), (side) => side === whose));
    const cells = wrote('theirs') && !wrote('known') ? all.flatMap((state): Written[] => {
      const home: CellId = [state.row, state.column], place = grids.placeOf(grid, ...home);
      return place ? [{ home, place, mine: homes.without(state, 'theirs'), theirs: homes.without(state, 'mine') }] : [];
    }) : [];
    const gone = cells.flatMap(({ home }) => homes.deletedBy(home))[0];
    const row = cells[0]?.place.row;
    // What nobody has touched was there before.
    if (row === undefined || cells.some(({ place }) => place.row !== row) || homes.inRow(row).some(({ home }) => !homes.stateOf(home))) continue;
    begun.add(row);
    if (homes.isCrowded(all)) crowded.push({ row, cells, gone });
  }
  return { crowded: crowded.sort((a, b) => a.row - b.row), begun };
}

function* makingRoom(whole: Whole, grid: ObjectId, homes: Homes): Generator<Op> {
  const { crowded, begun } = crowdedIn(whole, grid, homes), blocks: Crowded[][] = [], { path } = whole.sheet(grid)!;
  const put = (place: CellPlace, home: CellId, cell: Cell | undefined): CellChange => [place.row, place.column, cell ? whole.moved(grid, cell, home, place) : null];
  // One side has deleted the row meanwhile, and for the other there was something else in it.
  const single = crowded.flatMap(({ cells, gone }) => (gone ? cells.map(({ home, place, mine, theirs }) => put(place, home, gone === 'mine' ? theirs : mine)) : []));
  if (single.length) yield { path: [...path, 'grid'], edit: { cells: single } satisfies GridEdit };
  for (const one of crowded.filter(({ gone }) => !gone)) {
    if (blocks.at(-1)?.at(-1)?.row === one.row - 1) blocks.at(-1)!.push(one);
    else blocks.push([one]);
  }
  // From the last one on, so that the others stay where they are.
  for (const block of blocks.reverse()) {
    const first = block[0]!.row, { length: count } = block;
    let end = first + count;
    while (begun.has(end)) end++;          // the others went on, and what they wrote stays together
    if (end + count > MAX_ROWS) continue;
    yield { path: [...path, 'grid'], edit: { insert: 'rows', at: end, count } satisfies GridEdit };
    const cells = block.flatMap(({ cells }, i) => cells.flatMap(({ home, place, mine, theirs }) =>
      [put(place, home, theirs), ...(mine ? [put({ row: end + i, column: place.column }, home, mine)] : [])]));
    yield { path: [...path, 'grid'], edit: { cells } satisfies GridEdit };
    // A table that has grown with them has them all.
    for (const [i, table] of (whole.sheet(grid)!.sheet.tables ?? []).entries()) {
      const range = parseRange(table.range), isPart = range && !table.totals && range.top < first && range.bottom >= first && range.bottom < end + count;
      if (isPart) yield { path: [...path, 'tables', i, 'range'], set: rangeName({ ...range, bottom: end + count - 1 }) };
    }
  }
}
