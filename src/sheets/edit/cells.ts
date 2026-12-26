// The grid of a sheet in a replica (core/edit/replica.ts). Rows and columns are sequences, whose elements have nothing in
// them but their properties, such as a height. Cells are registers named by the identities of their row and column, so a
// value lands in its cell whoever inserts rows above it. The content of a cell and each property of its format are values
// of their own: someone can make a cell bold while others type in it and give it a color. What is in a cell can be carried to
// another (places.ts), and is known by where it was at first: that is the row and column of a register.
//
// Cells whose row or column is deleted (or both, which may come back in either order) wait outside of the grid.
import { get, type EditOp, type Op } from '../../core/document/op.ts';
import { propertyId, type CarryOp, type CellChange, type ChangeOp, type ObjectId } from '../../core/edit/change.ts';
import type { Elements, Piece, Step } from '../../core/edit/elements.ts';
import type { CellPlace, Grids, Host } from '../../core/edit/grids.ts';
import type { Applied } from '../../core/edit/history.ts';
import { BASE, type Id, type IdRange, type Run } from '../../core/edit/sequence.ts';
import { addEntry, ENDLESS, inForce, START, type CellsOp, type Entry } from '../../core/edit/state.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { patch } from '../../core/text/delta.ts';
import { isEmpty } from '../../core/text/text.ts';
import { internFormat } from '../format.ts';
import { Grid, gridOf, MAX_COLUMNS, MAX_ROWS, placesOf, whereOf, WHOLE_SHEET, type Carried, type GridData, type GridEdit } from '../grid.ts';
import type { Cell, CellFormat, Sheet } from '../model.ts';
import { cut, type Stretches } from '../stretches.ts';
import { Axis, axisOf } from './axis.ts';
import { fitsCell } from './fits.ts';
import { LineEdits } from './lines.ts';
import { Carries, idOf, keyOf, placesNow, rowsCarried, together, type Key, type Places } from './places.ts';
import { carriedText, isNoted, isSameCell, seenFrom, type CellId } from './carried.ts';
import { PLAIN } from './selection.ts';

type What = 'rows' | 'columns';

const LIMITS = { rows: MAX_ROWS, columns: MAX_COLUMNS };
const MOST_CARRIED = 100_000;              // rows of one change, or half a second. An editor makes it a thousand at most (core/edit/pieces.ts)
const NONE = Object.freeze({});

export interface CellRegister {
  readonly row: Id;
  readonly column: Id;
  readonly parts: Map<string, Entry[]>;    // the latest at the end, as for properties
}

class Table<T> {                           // by row and column
  readonly rows = new Map<Key, Map<Key, T>>();

  get(row: Id, column: Id): T | undefined {
    return this.rows.get(keyOf(row))?.get(keyOf(column));
  }

  set(row: Id, column: Id, value: T | undefined): void {
    const key = keyOf(row), cells = this.rows.get(key);
    if (value === undefined) {
      cells?.delete(keyOf(column));
      if (cells?.size === 0) this.rows.delete(key);
    } else if (cells) cells.set(keyOf(column), value);
    else this.rows.set(key, new Map([[keyOf(column), value]]));
  }
}

interface State {
  readonly registers: Table<CellRegister>; // of the cells that someone has changed
  readonly carries: Carries;
  readonly outside: Table<Cell>;           // by where they would be
  readonly touched: Set<CellRegister>;     // the grid does not show what is in force yet
}

// A cell as 'content' and the properties of its format. An empty cell whose format says nothing does not look like its row
// or column, which has to be said by a property.
type Parts = Readonly<Record<string, unknown>>;

function partsOf(cell: Cell | null | undefined): Parts {
  if (!cell) return NONE;
  const { format, ...content } = cell;
  return !isEmpty(content) ? { ...format, content } : { ...(format && isEmpty(format) ? PLAIN : format) };
}

export const hasContent = ({ format: _, ...content }: Cell): boolean => !isEmpty(content);

export function cellOf({ content, ...format }: Parts): Cell | undefined {
  const hasFormat = Object.values(format).some((value) => value !== undefined);
  return content || hasFormat ? { ...(content as Cell | undefined), ...(hasFormat && { format: internFormat(format) }) } : undefined;
}

// What is only known here of a grid, and not in every document.
export interface SheetGrids extends Grids {
  changed(): Iterable<ObjectId>;           // those in which somebody has written or carried something
  carries(grid: ObjectId): Carries;
  registers(grid: ObjectId): ReadonlyMap<Key, ReadonlyMap<Key, CellRegister>>; // by the home of each: the row, and the column
  waiting(grid: ObjectId): Iterable<readonly [place: CellId, cell: Cell]>; // in deleted rows or columns
  contentOf(grid: ObjectId, home: CellId): Cell | undefined;               // wherever it is
}

// `moved` hears of every grid whose rows or columns come or go, those of deleted sheets too.
export const grids = (moved: (grid: ObjectId) => void) => (host: Host): SheetGrids => {
  const states = new Map<ObjectId, State>();
  const stateOf = (grid: ObjectId): State => {
    let state = states.get(grid);
    if (!state) states.set(grid, (state = { registers: new Table(), carries: new Carries(), outside: new Table(), touched: new Set() }));
    return state;
  };
  const gridAt = (id: ObjectId): unknown => {
    const { holder, path } = host.locate(id);
    return get(holder.value, path);
  };
  const axis = (grid: ObjectId, what: What): Axis | undefined => {
    const order = host.orderIfAny(propertyId(grid, what));
    return order && axisOf(order.sequence);
  };
  const indexOf = (axis: Axis | undefined, id: Id, what: What): number | undefined => {
    const index = axis ? axis.find(id[0], id[1]) : id[0] === BASE && id[1] < LIMITS[what] ? id[1] : -1;
    return index >= 0 ? index : undefined;
  };

  // ---- rows and columns ----

  const elements = (grid: ObjectId, what: What): Elements<readonly Piece[]> => ({
    limit: LIMITS[what],
    length: () => LIMITS[what],
    blank: (length) => [{ length, props: NONE }],
    slice: (value, from, to) => infosOf(value as Grid, what, from, to),
    split(content, offset) {
      const before: Piece[] = [], after: Piece[] = [];
      let at = 0;
      for (const { length, props } of content) {
        const first = Math.min(Math.max(offset - at, 0), length);
        if (first) before.push({ length: first, props });
        if (first < length) after.push({ length: length - first, props });
        at += length;
      }
      return [before, after];
    },
    pieces: (content) => content,
    format: (content, _, { props }) => content.map((piece) => ({ length: piece.length, props: patch(piece.props, props) })),
    ops(steps, value) {
      const back: Run<unknown>[] = [], gone: [number, number][] = [], come: [number, number][] = [];
      const infos = new LineEdits(what);
      // As many go as come, for a sheet has always the same number of rows. If there are only insertions, the last rows
      // are pushed out by them; if there are only deletions, empty ones come up by themselves. What is deleted goes
      // first, or insertions would push out rows that are to stay.
      const end = LIMITS[what], isPushed = steps.some((step) => 'remove' in step && step.at + step.count === end);
      for (const step of steps) {
        if (!('remove' in step)) continue;
        putOutside(grid, what, value as Grid, step);
        if (step.at + step.count < end) gone.push([step.at, step.count]);
      }
      let shift = 0, added = 0;
      for (const step of steps) {
        const { run, count } = step, at = step.at + shift;
        if ('format' in step) infos.add(at, count, step.format.props ?? NONE);
        else if ('remove' in step) shift -= count;
        else {
          const last = come.at(-1);
          if (last?.[0] === at - added) last[1] += count;
          else if (isPushed || at + count < end) come.push([at - added, count]);
          added += count;
          let start = at;
          for (const { length, props } of step.insert) {
            infos.add(start, length, props);
            start += length;
          }
          back.push(run);
          shift += count;
        }
      }
      const cells = back.length ? takeBack(grid, what, back) : [], edits: GridEdit[] = [
        ...(gone.length ? [{ delete: what, ...whereOf(gone) }] : []), ...(come.length ? [{ insert: what, ...whereOf(come) }] : []),
        ...infos.edits(), ...(cells.length ? [{ cells }] : []),
      ];
      if (steps.some((step) => !('format' in step))) moved(grid);
      return edits.map((edit): Op => ({ path: [], edit }));
    },
  });

  const putOutside = (grid: ObjectId, what: What, value: Grid, { run, at, count }: Step<unknown>): void => {
    const { outside } = stateOf(grid), others = axis(grid, what === 'rows' ? 'columns' : 'rows');
    const range = what === 'rows'
      ? { ...WHOLE_SHEET, top: at, bottom: at + count - 1 }
      : { ...WHOLE_SHEET, left: at, right: at + count - 1 };
    for (const [row, column, cell] of value.cells(range)) {
      const own: Id = [run.client, run.counter + (what === 'rows' ? row : column) - at], other = what === 'rows' ? column : row;
      const theirs: Id = others ? others.idAt(other) : [BASE, other];
      if (what === 'rows') outside.set(own, theirs, cell);
      else outside.set(theirs, own, cell);
    }
  };

  // The cells of rows or columns that have come back, if they are not missing the other way too.
  const takeBack = (grid: ObjectId, what: What, runs: readonly Run<unknown>[]): (readonly [number, number, Cell])[] => {
    const { outside } = stateOf(grid);
    if (!outside.rows.size) return [];
    const rows = axis(grid, 'rows'), columns = axis(grid, 'columns');
    const found: [row: Id, column: Id, at: number, from: number, cell: Cell][] = [];
    const isBack = ([client, counter]: Id): boolean =>
      runs.some((run) => run.client === client && run.counter <= counter && counter < run.counter + run.length);
    for (const [rowKey, cells] of outside.rows) {
      const row = idOf(rowKey), at = what === 'columns' || isBack(row) ? indexOf(rows, row, 'rows') : undefined;
      if (at === undefined) continue;
      for (const [columnKey, cell] of cells) {
        const column = idOf(columnKey), from = what === 'rows' || isBack(column) ? indexOf(columns, column, 'columns') : undefined;
        if (from !== undefined) found.push([row, column, at, from, cell]);
      }
    }
    for (const [row, column] of found) outside.set(row, column, undefined);
    return found.map(([, , at, from, cell]) => [at, from, cell]);
  };

  // ---- cells ----

  const presentIn = (grid: ObjectId): ((row: Id, column: Id) => Cell | undefined) => {
    const value = gridAt(grid) as Grid, rows = axis(grid, 'rows'), columns = axis(grid, 'columns'), { outside, carries } = stateOf(grid);
    return (...home) => {
      const place = carries.shownAt(home), [row, column] = place, at = indexOf(rows, row, 'rows'), from = indexOf(columns, column, 'columns');
      return carriedCell(at === undefined || from === undefined ? outside.get(row, column) : value.cell(at, from), place, home);
    };
  };

  // Where a content is in the grid now, if it is.
  const placeOf = (grid: ObjectId, rowId: Id, columnId: Id): CellPlace | undefined => {
    const [rowNow, columnNow] = stateOf(grid).carries.now.placeOf([rowId, columnId]);
    const row = indexOf(axis(grid, 'rows'), rowNow, 'rows'), column = indexOf(axis(grid, 'columns'), columnNow, 'columns');
    return row === undefined || column === undefined ? undefined : { row, column };
  };

  // Where in rows or columns that somebody has brought in there is something from elsewhere now, of what was carried. Whole rows are,
  // when they are deleted, so only the cells that have something are looked at.
  const carriedInto = function* ({ object, carry, goes }: CarryOp): Generator<readonly [Id, Id]> {
    if (goes) return;
    const { now } = stateOf(object).carries, value = gridAt(object) as Grid, rows = axis(object, 'rows'), columns = axis(object, 'columns');
    for (const { home, place: [row, [client, counter]], length } of placesNow(carry, now)) {
      const isNew = [row, [client, counter] as Id].some((id, i) => id[0] !== BASE && keyOf(id) !== keyOf(home[i]!));
      const at = isNew ? indexOf(rows, row, 'rows') : undefined;
      for (const [, from] of at === undefined ? [] : value.cells({ ...WHOLE_SHEET, top: at, bottom: at })) {
        const column = idIn(columns, from), offset = column[1] - counter;
        if (column[0] === client && offset >= 0 && offset < length) yield [row, column];
      }
    }
  };

  // Puts what has been carried elsewhere there.
  const carryAll = (grid: ObjectId, { carries, outside }: State): void => {
    const since = carries.take();
    if (!since) return;
    const value = gridAt(grid) as Grid, rows = axis(grid, 'rows'), columns = axis(grid, 'columns'), cells = new Map<number, [number, number, Cell | null]>();
    const put = (row: Id, at: number | undefined, column: Id, cell: Cell | undefined): void => {
      const from = at === undefined ? undefined : indexOf(columns, column, 'columns');
      if (at === undefined || from === undefined) outside.set(row, column, cell);
      else cells.set(at * MAX_COLUMNS + from, [at, from, cell ?? null]);
    };
    const come: (readonly [row: Id, at: number | undefined, column: Id, cell: Cell])[] = [];
    let hasFormulas = false;
    for (const key of since.rows()) {
      const row = idOf(key), at = indexOf(rows, row, 'rows');
      const here = at === undefined ? [] : Array.from(value.cells({ ...WHOLE_SHEET, top: at, bottom: at }), ([, from, cell]) => [idIn(columns, from), cell] as const);
      // Where the cells beside the last one go as well.
      let first: Id = [BASE, 0], length = 0, to: CellId = [row, first], toAt = at;
      for (const [column, cell] of [...here, ...Array.from(outside.rows.get(key) ?? [], ([from, cell]) => [idOf(from), cell] as const)]) {
        if (column[0] !== first[0] || column[1] < first[1] || column[1] >= first[1] + length) {
          first = column;
          ({ cell: to, length } = since.look('home', [row, column], MAX_COLUMNS));
          toAt = indexOf(rows, to[0], 'rows');
        }
        const toColumn: Id = [to[1][0], to[1][1] + column[1] - first[1]];
        if (isSameCell([row, column], [to[0], toColumn])) continue;
        put(row, at, column, undefined);
        come.push([to[0], toAt, toColumn, carriedCell(cell, [row, column], [to[0], toColumn])]);
        hasFormulas ||= cell.formula !== undefined;
      }
    }
    for (const place of come) put(...place);
    if (hasFormulas) moved(grid);
    if (cells.size) host.apply(host.locate(grid), { path: [], edit: { cells: [...cells.values()] } satisfies GridEdit });
  };

  return {
    axis: (grid, key) => {
      const isAxis = (key === 'rows' || key === 'columns') && gridAt(grid) instanceof Grid;
      return isAxis ? (elements(grid, key) as Elements) : undefined;
    },

    *translate(grid, op: EditOp): Generator<ChangeOp> {
      const edit = op.edit as GridEdit;
      if ('cells' in edit) {
        const value = gridAt(grid) as Grid, rows = axis(grid, 'rows'), columns = axis(grid, 'columns'), { carries } = stateOf(grid);
        const { carried } = edit;
        if (carried) yield { object: grid, carry: carriedIn(carried, carries.now, rows, columns) };
        const cells = !carried ? changesOf(edit.cells, rows, columns, carries.now, { before: (row, column) => value.cell(row, column) })
          : changesOf(withAll(value, edit.cells, carried), rows, columns, carries.now, {
            before: carriedFrom(value, carried, (row, column) => [idIn(rows, row), idIn(columns, column)]),
            along: carried.some(({ from, to }) => from.top !== to.row) ? 'rows' : 'columns',
          });
        if (cells.length) yield { object: grid, cells };
        return;
      }
      const what = 'insert' in edit ? edit.insert : 'delete' in edit ? edit.delete : 'rows' in edit ? 'rows' : 'columns';
      const object = propertyId(grid, what), places = placesOf(edit).flatMap(([at, count]): [number, number][] => {
        if (at < 0) throw new RangeError(`There are no ${what} before the first`);
        const left = Math.min(count, LIMITS[what] - at);
        return left > 0 ? [[at, left]] : [];
      });
      if (!places.length) return;
      const { sequence } = host.order(object);
      if ('delete' in edit && what === 'rows') {
        const across = host.orderIfAny(propertyId(grid, 'columns'))?.sequence.idsAt(0, MAX_COLUMNS) ?? [[BASE, 0, MAX_COLUMNS]];
        const { now } = stateOf(grid).carries, all = parted(gridAt(grid) as Grid, places);
        for (const goes of ['nothing', 'something'] as const) {
          const rows = all[goes].flatMap(([at, count]) => sequence.idsAt(at, count));
          if (rows.length) yield { object: grid, carry: goingWith(rows, across, now), goes };
        }
      }
      if ('delete' in edit) yield { object, delete: places.flatMap(([at, count]) => sequence.idsAt(at, count)) };
      else if ('insert' in edit) for (const [at, count] of places.reverse()) yield { object, ...sequence.gapAt(at), add: count };
      else yield { object, format: sequence.endsOf(places), props: 'rows' in edit ? edit.rows : edit.columns };
    },

    write(by: Applied, id: Id, op: CellsOp | CarryOp): void {
      const { registers, touched, carries } = stateOf(op.object);
      if ('carry' in op) return carries.add(by, id, op);
      const present = presentIn(op.object);
      for (const [row, column, changes] of op.cells) {
        let register = registers.get(row, column);
        if (!register) registers.set(row, column, (register = { row, column, parts: new Map() }));
        for (const [part, now] of Object.entries(changes)) {
          let entries = register.parts.get(part);
          if (!entries) {
            register.parts.set(part, (entries = [{ id: START, value: entryOf(partsOf(present(row, column)), part) }]));
          }
          addEntry(entries, { id, by, value: now ?? undefined });
        }
        touched.add(register);
      }
    },

    settle(op: CellsOp | CarryOp): void {
      const { registers, touched, carries } = stateOf(op.object);
      if ('carry' in op) return carries.settle(op);
      for (const [row, column] of op.cells) touched.add(registers.get(row, column)!);
    },

    *written(by: Applied, op: CellsOp | CarryOp) {
      const { registers } = stateOf(op.object);
      if ('carry' in op) return yield* carriedInto(op);
      for (const [row, column, { content }] of op.cells) {
        if (content && placeOf(op.object, row, column) && inForce(registers.get(row, column)!.parts.get('content')!).by === by) yield [row, column] as const;
      }
    },

    misfit(op: CellsOp | CarryOp): string | undefined {
      const { object } = op;
      const areThere = (what: What): ((ids: IdRange) => boolean) => {
        const order = host.orderIfAny(propertyId(object, what));
        return order ? (ids) => order.sequence.has(ids) : ([client, first, length]) => client === BASE && first + length <= ENDLESS;
      };
      const areRows = areThere('rows'), areColumns = areThere('columns');
      if ('carry' in op) {
        // Nobody has more than that in a sheet, and it is done row by row.
        const isTooMuch = op.carry.some(([rows, columns]) => rows[2] > MAX_ROWS || columns[2] > MAX_COLUMNS) ||
          op.carry.reduce((sum, [rows, columns]) => sum + rows[2] * columns[2], 0) > MAX_ROWS * MAX_COLUMNS;
        if (isTooMuch || rowsCarried(op.carry) > MOST_CARRIED) return 'It carries more than there can be';
        const areAll = op.carry.every(([rows, columns, toRows, toColumns]) => [rows, toRows].every(areRows) && [columns, toColumns].every(areColumns));
        return areAll ? undefined : 'It carries what is not there';
      }
      if (!op.cells.every(([row, column]) => areRows([...row, 1]) && areColumns([...column, 1]))) return 'It is about cells that are not there';
      const isWrong = op.cells.some(([, , parts]) => Object.entries(parts).some(([part, value]) => value !== null && !fitsCell(part, value)));
      return isWrong ? 'It puts something into a cell that does not belong there' : undefined;
    },

    update(): void {
      for (const [grid, state] of states) {
        carryAll(grid, state);
        const { outside, touched, carries } = state;
        if (!touched.size) continue;
        const value = gridAt(grid) as Grid, rows = axis(grid, 'rows'), columns = axis(grid, 'columns');
        const cells: [number, number, Cell | null][] = [];
        for (const { parts, ...home } of touched) {
          const [row, column] = carries.now.placeOf([home.row, home.column]), at = indexOf(rows, row, 'rows'), from = indexOf(columns, column, 'columns'), isShown = at !== undefined && from !== undefined;
          const old = isShown ? value.cell(at, from) : outside.get(row, column);
          const now = cellOf({
            ...partsOf(old), ...Object.fromEntries(Array.from(parts, ([part, entries]) => [part, inForce(entries).value])),
          });
          const cell = parts.has('content') ? carriedCell(now, [home.row, home.column], [row, column]) : now;
          if (equal(cell, old)) continue;
          if (cell !== now || isNoted(cell)) moved(grid); // for it says so
          if (isShown) cells.push([at, from, cell ?? null]);
          else outside.set(row, column, cell);
        }
        touched.clear();
        if (cells.length) host.apply(host.locate(grid), { path: [], edit: { cells } satisfies GridEdit });
      }
    },

    *cells() {
      for (const [grid, { registers }] of states) {
        for (const cells of registers.rows.values()) for (const cell of cells.values()) yield { grid, ...cell };
      }
    },
    placeOf,
    changed: () => states.keys(),
    carries: (grid) => stateOf(grid).carries,
    registers: (grid) => stateOf(grid).registers.rows,
    *waiting(grid) {
      for (const [row, cells] of stateOf(grid).outside.rows) for (const [column, cell] of cells) yield [[idOf(row), idOf(column)], cell];
    },
    contentOf: (grid, home) => presentIn(grid)(...home),

    // A sheet as plain data, and back.
    pack: (item) => (isSheet(item) && item.grid instanceof Grid ? { ...item, grid: item.grid.toJSON() } : item),
    unpack: (item) => (isSheet(item) && !(item.grid instanceof Grid) ? { ...item, grid: unpacked(item.grid) } : item),
  };
};

const isSheet = (item: unknown): item is Sheet => typeof item === 'object' && item !== null && 'grid' in item;

function unpacked({ cells = [], rows = [], columns = [] }: GridData): Grid {
  const shared = <T extends { readonly format?: CellFormat }>(value: T): T =>
    (value.format ? { ...value, format: internFormat(value.format) } : value);
  return gridOf({
    cells: Array.from(cells, ([row, column, cell]) => [row, column, shared(cell)] as const),
    rows: Array.from(rows, ([at, count, info]) => [at, count, shared(info)] as const),
    columns: Array.from(columns, ([at, count, info]) => [at, count, shared(info)] as const),
  });
}

type Cells = Extract<GridEdit, { cells: unknown }>['cells'];
type Before = (row: number, column: number, place: CellId) => Cell | undefined;

const carriedCell = <C extends Cell | undefined>(cell: C, from: CellId, to: CellId): C => {
  const formula = cell?.formula === undefined ? undefined : carriedText(cell.formula, from, to);
  return formula === cell?.formula ? cell : { ...cell, formula } as C;
};

// Whether the content of a cell is that of another one, which was carried there.
function saysTheSame(old: Cell | undefined, cell: Cell | null, place: CellId, along: What | undefined): boolean {
  const { format: _, formula: before, ...others } = old ?? {}, { format: __, formula: after, ...rest } = cell ?? {};
  if (!equal(others, rest)) return false;
  if (before === undefined || after === undefined || (before === after && !along)) return before === after;
  const { text, leadsTo } = seenFrom(after, place);
  return !(along && leadsTo[along]) && text === seenFrom(before, place).text;
}

// What is in the cells once something has been carried from one to another.
function carriedFrom(grid: Grid, carried: readonly Carried[], idAt: (row: number, column: number) => CellId): Before {
  const byRow = new Map<number, Carried[]>();
  for (const one of carried) {
    for (let row = one.to.row; row <= one.to.row + one.from.bottom - one.from.top; row++) {
      const all = byRow.get(row);
      if (all) all.push(one);
      else byRow.set(row, [one]);
    }
  }
  const comeTo = (row: number, column: number): Carried | undefined =>
    byRow.get(row)?.find(({ from, to }) => column >= to.column && column <= to.column + from.right - from.left);
  return (row, column, place) => {
    const one = comeTo(row, column);
    if (!one) return grid.cell(row, column);
    const at = row - one.to.row + one.from.top, across = column - one.to.column + one.from.left;
    return carriedCell(grid.cell(at, across), idAt(at, across), place);
  };
}

// An edit says nothing of a cell that is to be as the one was that is there now. But it is another one that comes there.
function withAll(grid: Grid, cells: Cells, carried: readonly Carried[]): Cells {
  const all = new Map(cells.map((cell) => [cell[0] * MAX_COLUMNS + cell[1], cell]));
  const add = (row: number, column: number): void => {
    const key = row * MAX_COLUMNS + column;
    if (!all.has(key)) all.set(key, [row, column, grid.cell(row, column) ?? null]);
  };
  for (const { from, to } of carried) {
    const [down, right] = [to.row - from.top, to.column - from.left];
    for (const [row, column] of grid.cells(from)) add(row + down, column + right);
    for (const [row, column] of grid.cells({ top: from.top + down, bottom: from.bottom + down, left: from.left + right, right: from.right + right })) add(row, column);
  }
  return [...all.values()];
}

function carriedIn(carried: readonly Carried[], now: Places, rows: Axis | undefined, columns: Axis | undefined): CarryOp['carry'] {
  return together(function* () {
    for (const { from, to } of carried) {
      const across: { readonly from: Id; readonly to: Id; length: number }[] = [];
      for (let i = 0; i <= from.right - from.left; i++) {
        const [a, b] = [idIn(columns, from.left + i), idIn(columns, to.column + i)], last = across.at(-1);
        if (last && isNext(last.from, a, last.length) && isNext(last.to, b, last.length)) last.length++;
        else across.push({ from: a, to: b, length: 1 });
      }
      for (let i = 0; i <= from.bottom - from.top; i++) {
        const [row, toRow] = [idIn(rows, from.top + i), idIn(rows, to.row + i)];
        for (const { from, to, length } of across) yield* now.stretches([row, from], [toRow, to], length);
      }
    }
  }());
}
const idIn = (axis: Axis | undefined, index: number): Id => (axis ? axis.idAt(index) : [BASE, index]);

// Of some rows the stretches in which there is something, and the others.
function parted(grid: Grid, places: readonly (readonly [at: number, count: number])[]): Record<NonNullable<CarryOp['goes']>, [at: number, count: number][]> {
  const something: [at: number, count: number][] = [], nothing: [at: number, count: number][] = [];
  for (const [at, count] of places) {
    let next = at;
    for (const [row, , cell] of grid.cells({ ...WHOLE_SHEET, top: at, bottom: at + count - 1 })) {
      if (row < next || !hasContent(cell)) continue;
      const last = something.at(-1);
      if (row > next) nothing.push([next, row - next]);
      if (last && row === last[0] + last[1]) last[1]++;
      else something.push([row, 1]);
      next = row + 1;
    }
    if (next < at + count) nothing.push([next, at + count - next]);
  }
  return { something, nothing };
}

// All that is in some rows.
const goingWith = (rows: readonly IdRange[], across: readonly IdRange[], now: Places): CarryOp['carry'] => together(function* () {
  for (const [client, first, length] of rows) {
    let from = 0;
    for (const at of [...now.changedIn('place', [client, first, length]), length]) {
      for (const [whose, column, width] of across) {
        const cell: CellId = [[client, first + from], [whose, column]];
        if (at > from) yield { home: cell, place: cell, length: width, rows: at - from };
      }
      for (const [whose, column, width] of at < length ? across : []) {
        const cell: CellId = [[client, first + at], [whose, column]];
        yield* now.stretches(cell, cell, width);
      }
      from = at + 1;
    }
  }
}());
const isNext = ([client, counter]: Id, [other, next]: Id, by: number): boolean => client === other && counter + by === next;

// What is new about some cells. What a formula says of its own row goes along with it (carried.ts). Whoever carries one that says
// something of others says it, also if it is as before, or another one who does so at the same time could have said something else.
function changesOf(
  cells: Cells, rows: Axis | undefined, columns: Axis | undefined, now: Places,
  { before, along }: { readonly before: Before; readonly along?: What }, // what is carried
): CellChange[] {
  const last = new Map<number, (typeof cells)[number]>(); // if a cell is there twice
  for (const cell of cells) if (cell[0] < MAX_ROWS && cell[1] < MAX_COLUMNS) last.set(cell[0] * MAX_COLUMNS + cell[1], cell);
  const result: CellChange[] = [], ids = [new Map<number, Id>(), new Map<number, Id>()] as const;
  const id = (axis: Axis | undefined, known: Map<number, Id>, index: number): Id => {
    let found = known.get(index);
    if (!found) known.set(index, (found = axis ? axis.idAt(index) : [BASE, index]));
    return found;
  };
  for (const [row, column, cell] of last.values()) {
    const place: CellId = [id(rows, ids[0], row), id(columns, ids[1], column)], old = before(row, column, place);
    if (old === cell && !along) continue;
    const parts = partsOf(old), after = partsOf(cell);
    const changes: Record<string, unknown> = {};
    for (const part in parts) if (entryOf(after, part) === undefined) setEntry(changes, part, null);
    for (const part in after) {
      const value = entryOf(after, part);
      if (part === 'content' ? !saysTheSame(old, cell, place, along) : !equal(entryOf(parts, part), value)) setEntry(changes, part, value ?? null);
    }
    if (isEmpty(changes)) continue;
    const home = now.homeOf(place), { content } = changes;
    result.push([...home, content ? { ...changes, content: carriedCell(content, place, home) } : changes]);
  }
  return result;
}

// The properties of some rows or columns, those without any included.
function infosOf(grid: Grid, what: What, from: number, to: number): Piece[] {
  const pieces: Piece[] = [];
  let next = from;
  const infos: Stretches<object> = what === 'rows' ? grid.rowInfos : grid.columnInfos;
  for (const { at, count, info } of cut(infos, from, to)) {
    if (at > next) pieces.push({ length: at - next, props: NONE });
    pieces.push({ length: count, props: info });
    next = at + count;
  }
  if (next < to) pieces.push({ length: to - next, props: NONE });
  return pieces;
}
