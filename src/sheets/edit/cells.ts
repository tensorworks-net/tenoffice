// The grid of a sheet in a replica (core/edit/replica.ts). Rows and columns are sequences, whose elements have nothing in
// them but their properties, such as a height. Cells are registers named by the identities of their row and column, so a
// value lands in its cell whoever inserts rows above it. The content of a cell and each property of its format are values
// of their own: someone can make a cell bold while others type in it and give it a color.
//
// Cells whose row or column is deleted (or both, which may come back in either order) wait outside of the grid.
import { get, type EditOp, type Op } from '../../core/document/op.ts';
import { propertyId, type CellChange, type ChangeOp, type ObjectId } from '../../core/edit/change.ts';
import type { Elements, Piece, Step } from '../../core/edit/elements.ts';
import type { Grids, Host } from '../../core/edit/grids.ts';
import type { Applied } from '../../core/edit/history.ts';
import { BASE, type Id, type Run } from '../../core/edit/sequence.ts';
import { addEntry, ENDLESS, inForce, START, type CellsOp, type Entry } from '../../core/edit/state.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { patch } from '../../core/text/delta.ts';
import { isEmpty } from '../../core/text/text.ts';
import { internFormat } from '../format.ts';
import { Grid, gridOf, MAX_COLUMNS, MAX_ROWS, placesOf, whereOf, WHOLE_SHEET, type GridData, type GridEdit } from '../grid.ts';
import type { Cell, CellFormat, Sheet } from '../model.ts';
import { cut, type Stretches } from '../stretches.ts';
import { Axis, axisOf } from './axis.ts';
import { fitsCell } from './fits.ts';
import { LineEdits } from './lines.ts';
import { PLAIN } from './selection.ts';

type What = 'rows' | 'columns';
type Key = number | string;                // of a row or column: its index in the beginning, or 'client.counter'

const LIMITS = { rows: MAX_ROWS, columns: MAX_COLUMNS };
const NONE = Object.freeze({});

const keyOf = ([client, counter]: Id): Key => (client === BASE ? counter : `${client}.${counter}`);
const idOf = (key: Key): Id => (typeof key === 'number' ? [BASE, key] : (key.split('.').map(Number) as unknown as Id));

interface CellRegister {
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
  readonly outside: Table<Cell>;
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

function cellOf({ content, ...format }: Parts): Cell | undefined {
  const hasFormat = Object.values(format).some((value) => value !== undefined);
  return content || hasFormat ? { ...(content as Cell | undefined), ...(hasFormat && { format: internFormat(format) }) } : undefined;
}

// `moved` hears of every grid whose rows or columns come or go, those of deleted sheets too.
export const grids = (moved: (grid: ObjectId) => void) => (host: Host): Grids => {
  const states = new Map<ObjectId, State>();
  const stateOf = (grid: ObjectId): State => {
    let state = states.get(grid);
    if (!state) states.set(grid, (state = { registers: new Table(), outside: new Table(), touched: new Set() }));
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
    const value = gridAt(grid) as Grid, rows = axis(grid, 'rows'), columns = axis(grid, 'columns'), { outside } = stateOf(grid);
    return (row, column) => {
      const at = indexOf(rows, row, 'rows'), from = indexOf(columns, column, 'columns');
      return at === undefined || from === undefined ? outside.get(row, column) : value.cell(at, from);
    };
  };

  return {
    axis: (grid, key) => {
      const isAxis = (key === 'rows' || key === 'columns') && gridAt(grid) instanceof Grid;
      return isAxis ? (elements(grid, key) as Elements) : undefined;
    },

    *translate(grid, op: EditOp): Generator<ChangeOp> {
      const edit = op.edit as GridEdit;
      if ('cells' in edit) {
        const cells = changesOf(gridAt(grid) as Grid, edit.cells, axis(grid, 'rows'), axis(grid, 'columns'));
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
      if ('delete' in edit) yield { object, delete: places.flatMap(([at, count]) => sequence.idsAt(at, count)) };
      else if ('insert' in edit) for (const [at, count] of places.reverse()) yield { object, ...sequence.gapAt(at), add: count };
      else yield { object, format: sequence.endsOf(places), props: 'rows' in edit ? edit.rows : edit.columns };
    },

    write(by: Applied, id: Id, op: CellsOp): void {
      const { registers, touched } = stateOf(op.object), present = presentIn(op.object);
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

    settle(op: CellsOp): void {
      const { registers, touched } = stateOf(op.object);
      for (const [row, column] of op.cells) touched.add(registers.get(row, column)!);
    },

    misfit({ object, cells }: CellsOp): string | undefined {
      const isThere = (what: What): ((id: Id) => boolean) => {
        const order = host.orderIfAny(propertyId(object, what));
        return order ? (id) => order.sequence.has([...id, 1]) : (id) => id[0] === BASE && id[1] < ENDLESS;
      };
      const isRow = isThere('rows'), isColumn = isThere('columns'), areThere = cells.every(([row, column]) => isRow(row) && isColumn(column));
      if (!areThere) return 'It is about cells that are not there';
      const isWrong = cells.some(([, , parts]) => Object.entries(parts).some(([part, value]) => value !== null && !fitsCell(part, value)));
      return isWrong ? 'It puts something into a cell that does not belong there' : undefined;
    },

    update(): void {
      for (const [grid, { outside, touched }] of states) {
        if (!touched.size) continue;
        const value = gridAt(grid) as Grid, rows = axis(grid, 'rows'), columns = axis(grid, 'columns');
        const cells: [number, number, Cell | null][] = [];
        for (const { row, column, parts } of touched) {
          const at = indexOf(rows, row, 'rows'), from = indexOf(columns, column, 'columns'), isShown = at !== undefined && from !== undefined;
          const old = isShown ? value.cell(at, from) : outside.get(row, column);
          const cell = cellOf({
            ...partsOf(old), ...Object.fromEntries(Array.from(parts, ([part, entries]) => [part, inForce(entries).value])),
          });
          if (equal(cell, old)) continue;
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
    placeOf(grid, row, column) {
      const at = indexOf(axis(grid, 'rows'), row, 'rows'), from = indexOf(axis(grid, 'columns'), column, 'columns');
      return at === undefined || from === undefined ? undefined : { row: at, column: from };
    },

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

// What is new about some cells.
function changesOf(
  grid: Grid, cells: Extract<GridEdit, { cells: unknown }>['cells'], rows: Axis | undefined, columns: Axis | undefined,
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
    const old = grid.cell(row, column);
    if (old === cell) continue;
    const before = partsOf(old), after = partsOf(cell);
    const changes: Record<string, unknown> = {};
    for (const part in before) if (entryOf(after, part) === undefined) setEntry(changes, part, null);
    for (const part in after) {
      const now = entryOf(after, part);
      if (!equal(entryOf(before, part), now)) setEntry(changes, part, now ?? null);
    }
    if (!isEmpty(changes)) result.push([id(rows, ids[0], row), id(columns, ids[1], column), changes]);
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
