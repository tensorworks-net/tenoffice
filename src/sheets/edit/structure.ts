// Rows, columns and cells that come and go, with everything that refers to them.
import { applyAll, type Op } from '../../core/document/op.ts';
import { append } from '../../core/lists.ts';
import { MAX_COLUMNS, MAX_ROWS, WHOLE_SHEET, whereOf, type CellRange, type GridEdit } from '../grid.ts';
import type { Cell, ColumnInfo, RowInfo, Sheet, Workbook } from '../model.ts';
import { contains, intersection, parseRange, parseRanges, rangeName, rangesName } from '../refs.ts';
import { shiftReferences } from '../shift.ts';
import { landing } from '../shift-places.ts';
import {
  heightOf, nothing, putCells, select, selected, spillsOf, unspill, wholesIn, widthOf, type CellChange, type SheetCommand,
  type SheetSelection,
} from './selection.ts';
import { meets, unmerge } from './attached.ts';
import { infoAt, limitOf, LineEdits, linesIn, linesOf, seenAs, wholeLines, type Axis, type Lines } from './lines.ts';
import { calculatedCells, headerCells, setTableRange, tablesOf } from './table-cells.ts';
import { seen, unfiltered } from './visible.ts';

// ---- whole rows and columns ----

// As many rows or columns as each selected range has, before it. They look like the one before them. Nothing happens if
// cells would be pushed over the end of the sheet, or into an array formula.
export function insertLines(workbook: Workbook, selection: SheetSelection, axis: Axis): SheetCommand {
  const { index, ranges } = selected(workbook, selection), lines = linesIn(axis, ranges), ops = insertPieces(workbook, index, axis, lines);
  if (!ops) return nothing(selection);
  const now = inserted(lines).map(([first, last]) => wholeLines(axis, first, last));
  return { ops, selection: select(index, now, axis === 'rows' ? { row: now[0]!.top, column: 0 } : { row: 0, column: now[0]!.left }) };
}

// Before the first line of each piece as many as it has. No two pieces begin at the same line. Undefined if that cannot be.
export function insertPieces(workbook: Workbook, index: number, axis: Axis, lines: readonly Lines[]): Op[] | undefined {
  const sheet = workbook.sheets[index]!, { used } = sheet.grid, end = (axis === 'rows' ? used?.bottom : used?.right) ?? 0;
  const limit = limitOf(axis), now = inserted(lines), edit = { insert: axis, lines };
  if (now.some(([, last]) => last >= limit) || end + lines.reduce((sum, [first, last]) => sum + last - first + 1, 0) >= limit) return undefined;
  // An array can reach further than its last stored result. All of it has to fit after all insertions.
  if (wholesIn(sheet).some((area) => {
    const [from, to] = linesOf(axis, area);
    return landing(edit, to) >= limit || lines.some(([first]) => first > from && first <= to);
  })) {
    return undefined;
  }
  const moved = [gridOp(index, { insert: axis, ...whereOf(lines.map(counted)) }), ...shiftReferences(workbook, sheet.id, edit)];
  // What the new lines get does not depend on the formulas that have changed, so those can wait until somebody asks for them.
  const book = applyAll(workbook, moved.filter((op) => !('edit' in op && 'follows' in (op.edit as GridEdit))));
  const like = [...wholeMerges(index, sheet, axis, lines[0]!), ...likeBefore(book, index, axis, now)];
  return [...moved, ...like, ...(sheet.tables?.length ? inTables(applyAll(book, like), index, sheet, axis === 'rows' ? now : []) : [])];
}

const gridOp = (index: number, edit: GridEdit): Op => ({ path: ['sheets', index, 'grid'], edit });
const counted = ([first, last]: Lines): [at: number, count: number] => [first, last - first + 1];

// Where the new lines are among the others.
function inserted(lines: readonly Lines[]): Lines[] {
  let before = 0;
  return lines.map(([first, last]) => {
    const now: Lines = [first + before, last + before];
    before += last - first + 1;
    return now;
  });
}

// What is merged from the first to the last row or column still is after some came before the first, but its content has
// moved: now it begins there. `pushed`: the cells that moved, if not all of the sheet did.
const wholeMerges = (index: number, { merges = [] }: Sheet, axis: Axis, [at, end]: Lines, pushed = WHOLE_SHEET): Op[] => merges.flatMap((merge, i) => {
  const range = parseRange(merge), [first, last] = range ? linesOf(axis, range) : [1, 0];
  if (at > 0 || !range || first > 0 || last < limitOf(axis) - 1 || !contains(pushed, range)) return [];
  return [{ path: ['sheets', index, 'merges', i], set: rangeName({ ...range, [axis === 'rows' ? 'top' : 'left']: end + 1 }) }];
});

// New rows and columns get the size, the formats and the conditions of the one before them.
function likeBefore(workbook: Workbook, index: number, axis: Axis, lines: readonly Lines[]): Op[] {
  const sheet = workbook.sheets[index]!, { grid } = sheet, edits = new LineEdits(axis), cells: CellChange[] = [];
  const pick = <T extends RowInfo | ColumnInfo>(info: T | undefined): Partial<T> | undefined => {
    if (!info) return undefined;
    const { hidden: _hidden, collapsed: _collapsed, ...rest } = info;
    if (seenAs(sheet, axis) === false) return { ...rest, hidden: false } as Partial<T>;
    return Object.keys(rest).length ? rest as Partial<T> : undefined;
  };
  const longer = new Map<number, number>(); // by its last line, to where something reaches now
  for (const [at, last] of lines) {
    if (at === 0) continue;
    longer.set(at - 1, last);
    const info = pick(infoAt(grid, axis, at - 1));
    if (info) edits.add(at, last - at + 1, info);
    for (const [row, column, { format }] of grid.cells(wholeLines(axis, at - 1, at - 1))) {
      if (format) for (let i = at; i <= last; i++) cells.push(axis === 'rows' ? [i, column, { format }] : [row, i, { format }]);
    }
  }
  const ops = [...edits.ops(index), ...putCells(index, sheet, cells)];
  const grow = (range: CellRange): CellRange => {
    const end = longer.get(linesOf(axis, range)[1]);
    return end === undefined ? range : { ...range, [axis === 'rows' ? 'bottom' : 'right']: end };
  };
  for (const key of ['conditions', 'validations'] as const) {
    sheet[key]?.forEach((item: { readonly ranges: string }, i: number) => {
      const old = parseRanges(item.ranges), grown = old.map(grow);
      if (grown.some((range, k) => range !== old[k])) ops.push({ path: ['sheets', index, key, i, 'ranges'], set: rangesName(grown) });
    });
  }
  return ops;
}

// Rows and columns that came into a table get its formulas and the names of its columns. `before` is the sheet without them.
function inTables(workbook: Workbook, index: number, before: Sheet, rows: readonly Lines[]): Op[] {
  const sheet = workbook.sheets[index]!;
  return putCells(index, sheet, tablesOf(sheet).flatMap((here) => {
    const old = before.tables?.find(({ id }) => id === here.table.id);
    return !old || old.range === here.table.range
      ? []
      : [...headerCells(sheet, here), ...rows.flatMap(([first, last]) =>
        calculatedCells(sheet, here, Math.max(first, here.data.top), Math.min(last, here.data.bottom)))];
  }));
}

export function deleteLines(workbook: Workbook, selection: SheetSelection, axis: Axis): SheetCommand {
  const { index, ranges } = (axis === 'rows' ? seen : selected)(workbook, selection), lines = linesIn(axis, ranges);
  const ops = deletePieces(workbook, index, axis, lines);
  if (!ops) return nothing(selection);
  const [first] = lines[0]!;
  return {
    ops,
    selection: select(index, wholeLines(axis, first, first), axis === 'rows' ? { row: first, column: 0 } : { row: 0, column: first }),
  };
}

// Moves and subtotal removal already know exactly which lines to remove, even across filtered gaps.
export function deletePieces(workbook: Workbook, index: number, axis: Axis, lines: readonly Lines[]): Op[] | undefined {
  if (!lines.length) return undefined;
  const sheet = workbook.sheets[index]!;
  const isCut = wholesIn(sheet).some((area) => lines.some(([first, last]) => {
    const [from, to] = linesOf(axis, area);
    return first <= to && last >= from && (first > from || last < to);
  }));
  if (isCut) return undefined;
  // A filter may go with all its columns.
  const filters = axis === 'rows' ? [] : [sheet.filter, ...(sheet.tables ?? []).map(({ filter }) => filter)].filter((filter) => {
    const range = filter && parseRange(filter.range);
    return range && lines.some(([first, last]) => first <= range.left && last >= range.right);
  });
  // With a formula that spills goes what it filled beyond these lines.
  const spilling = spillsOf(sheet).flatMap(({ row, column }): CellChange[] => {
    const at = axis === 'rows' ? row : column;
    return lines.some(([first, last]) => at >= first && at <= last) ? [[row, column, null]] : [];
  });
  const ops = [
    ...filters.flatMap((filter) => unfiltered(index, sheet, filter)),
    ...putCells(index, sheet, spilling),
    gridOp(index, { delete: axis, ...whereOf(lines.map(counted)) }),
    ...shiftReferences(workbook, sheet.id, { delete: axis, lines }),
  ];
  if (sheet.tables?.length) append(ops, withRows(applyAll(workbook, ops), index));
  return ops;
}

// A table has at least one row. One that has lost them all gets an empty one.
export function withRows(workbook: Workbook, index: number): Op[] {
  const ops: Op[] = [];
  let book = workbook;
  for (const { item } of tablesOf(workbook.sheets[index]!)) {
    const here = tablesOf(book.sheets[index]!).find((table) => table.item === item)!, { range, data, table } = here;
    if (data.bottom >= data.top || data.top >= MAX_ROWS) continue;
    const row = { ...range, top: data.top, bottom: data.top }, sheet = book.sheets[index]!;
    const isFree = !table.totals && sheet.grid.cells(row).next().done === true &&
      !(sheet.merges ?? []).some((merge) => meets(merge, row)) &&
      !tablesOf(sheet).some((other) => other.item !== item && intersection(other.range, row));
    const room = isFree ? [] : insertedCells(book, index, row, 'rows') ?? unmerge(index, sheet, [row]);
    const next = [...room, ...setTableRange(index, here, { ...range, bottom: range.bottom + 1 })];
    append(ops, next);
    book = applyAll(book, next);
  }
  return ops;
}

// ---- cells ----

// Makes room for cells: those that are selected move down or to the right, with what is behind them. In a table whole rows
// or columns of it do. Nothing happens if merged cells, a table or an array formula would come apart.
export const insertCells = (workbook: Workbook, selection: SheetSelection, push: 'down' | 'right'): SheetCommand =>
  shiftCells(workbook, selection, push === 'down' ? 'rows' : 'columns', true);
// The cells go, and those below or to the right take their place.
export const deleteCells = (workbook: Workbook, selection: SheetSelection, pull: 'up' | 'left'): SheetCommand =>
  shiftCells(workbook, selection, pull === 'up' ? 'rows' : 'columns', false);

function shiftCells(workbook: Workbook, selection: SheetSelection, axis: Axis, isInsert: boolean): SheetCommand {
  const { index, sheet, ranges } = selected(workbook, selection);
  if (ranges.some((range, i) => ranges.slice(0, i).some((other) => intersection(range, other)))) return nothing(selection);
  if (ranges.every((range) => contains(range, wholeLines(axis, ...linesOf(axis, range))))) {
    return isInsert ? insertLines(workbook, selection, axis) : deleteLines(workbook, selection, axis);
  }
  const wide = ranges.map((range) => inTable(sheet, range, axis));
  const ordered = wide.toSorted((a, b) => linesOf(axis, b)[0] - linesOf(axis, a)[0]);
  let book = workbook;
  const ops: Op[] = [];
  for (const range of ordered) {
    const next = isInsert ? insertedCells(book, index, range, axis) : deletedCells(book, index, range, axis);
    if (!next) return nothing(selection);
    append(ops, next);
    book = applyAll(book, next);
  }
  if (!isInsert) append(ops, withRows(book, index));
  return { ops, selection: wide.every((range, i) => range === ranges[i]) ? selection : select(index, wide) };
}

// In the data of a table, the range as wide or as high as the table.
function inTable(sheet: Sheet, range: CellRange, axis: Axis): CellRange {
  const here = tablesOf(sheet).find((table) => contains(
    axis === 'rows' ? { ...table.data, bottom: Math.max(table.data.top, table.data.bottom) } : table.range, range,
  ));
  if (!here) return range;
  const now = axis === 'rows'
    ? { ...range, left: here.range.left, right: here.range.right }
    : { ...range, top: here.range.top, bottom: here.range.bottom };
  return contains(range, now) ? range : now;
}

// The cells from a range on to the end of the sheet, in its rows or columns.
const bandOf = (range: CellRange, axis: Axis): CellRange =>
  (axis === 'rows' ? { ...range, bottom: MAX_ROWS - 1 } : { ...range, right: MAX_COLUMNS - 1 });

function comesApart(sheet: Sheet, range: CellRange, axis: Axis, isInsert: boolean): boolean {
  const band = bandOf(range, axis), across = axis === 'rows' ? 'columns' as const : 'rows' as const;
  const [low, high] = linesOf(across, range), [first, last] = linesOf(axis, range);
  const isTorn = (area: CellRange | undefined, asWhole: boolean): boolean => {
    if (!area) return false;
    if (!intersection(area, band)) return false;
    const [from, to] = linesOf(across, area), [start, end] = linesOf(axis, area);
    if (from < low || to > high) return true;
    // A part of it is all there is in the way: only what is a whole may not lose that.
    if (!asWhole) return false;
    return isInsert ? first > start || end + last - first + 1 >= limitOf(axis) : last >= start && (first > start || last < end);
  };
  // Rows of a table may come and go in it.
  const isAcross = (table: CellRange): boolean => contains(table, range) && linesOf(across, table).join() === `${low},${high}`;
  return (sheet.merges ?? []).some((merge) => isTorn(parseRange(merge), false)) ||
    wholesIn(sheet).some((area) => isTorn(area, true)) ||
    tablesOf(sheet).some((table) => isTorn(table.range, false) && !isAcross(table.range));
}

type Shifted = (workbook: Workbook, index: number, range: CellRange, axis: Axis) => Op[] | undefined;

// A formula whose results would come apart is as if just entered before the cells move.
const withSpills = (shifted: Shifted): Shifted => (workbook, index, range, axis) => {
  const band = bandOf(range, axis), across = axis === 'rows' ? 'columns' : 'rows', [low, high] = linesOf(across, range);
  const spilling = unspill(index, workbook.sheets[index]!, (area) => {
    const [from, to] = linesOf(across, area);
    return intersection(area, band) !== undefined && (from < low || to > high);
  });
  const moved = shifted(spilling.length ? applyAll(workbook, spilling) : workbook, index, range, axis);
  if (!moved) return undefined;
  const ops = [...spilling, ...moved];
  return pushesTableOnFilter(workbook, index, ops) ? undefined : ops;
};

// Of a filter that only a part moves of nothing does, and then a table may come to where it is.
function pushesTableOnFilter(workbook: Workbook, index: number, ops: readonly Op[]): boolean {
  if (!workbook.sheets[index]!.filter || !workbook.sheets[index]!.tables?.length) return false;
  const { filter, tables = [] } = applyAll(workbook, ops).sheets[index]!, filtered = filter && parseRange(filter.range);
  return filtered !== undefined && tables.some(({ range }) => meets(range, filtered));
}

const insertedCells = withSpills((workbook, index, range, axis) => {
  const sheet = workbook.sheets[index]!, isRows = axis === 'rows', count = isRows ? heightOf(range) : widthOf(range);
  const [at] = linesOf(axis, range), band = bandOf(range, axis);
  if (comesApart(sheet, range, axis, true)) return undefined;
  const lost = isRows ? { ...band, top: MAX_ROWS - count } : { ...band, left: MAX_COLUMNS - count };
  if (!sheet.grid.cells(lost).next().done) return undefined;
  const ops = movedBand(index, sheet, band, isRows ? count : 0, isRows ? 0 : count);
  const after = applyAll(workbook, ops).sheets[index]!, cells: CellChange[] = [];
  if (at > 0) {
    const before = isRows ? { ...range, top: at - 1, bottom: at - 1 } : { ...range, left: at - 1, right: at - 1 };
    for (const [row, column, { format }] of sheet.grid.cells(before)) {
      if (format) for (let i = 0; i < count; i++) cells.push(isRows ? [at + i, column, { format }] : [row, at + i, { format }]);
    }
  }
  append(ops, putCells(index, after, cells));
  append(ops, shiftReferences(workbook, sheet.id, { insert: axis, at, count, within: linesOf(isRows ? 'columns' : 'rows', range) }));
  append(ops, wholeMerges(index, sheet, axis, [at, at + count - 1], bandOf(range, axis)));
  return [...ops, ...inTables(applyAll(workbook, ops), index, sheet, isRows ? [[range.top, range.bottom]] : [])];
});

const deletedCells = withSpills((workbook, index, range, axis) => {
  const sheet = workbook.sheets[index]!, isRows = axis === 'rows', count = isRows ? heightOf(range) : widthOf(range);
  const [at, last] = linesOf(axis, range);
  if (comesApart(sheet, range, axis, false)) return undefined;
  const cleared = Array.from(sheet.grid.cells(range), ([row, column]): CellChange => [row, column, null]);
  const ops: Op[] = putCells(index, sheet, cleared);
  if (last < limitOf(axis) - 1) {
    const behind = isRows ? { ...bandOf(range, axis), top: last + 1 } : { ...bandOf(range, axis), left: last + 1 };
    append(ops, movedBand(index, applyAll(workbook, ops).sheets[index]!, behind, isRows ? -count : 0, isRows ? 0 : -count));
  }
  return [...ops, ...shiftReferences(workbook, sheet.id, { delete: axis, at, count, within: linesOf(isRows ? 'columns' : 'rows', range) })];
});

// The cells of a range so many rows and columns further. What was in their way is gone.
function movedBand(index: number, sheet: Sheet, from: CellRange, rows: number, columns: number): Op[] {
  const changes = new Map<number, CellChange>(), key = (row: number, column: number): number => row * MAX_COLUMNS + column;
  const found: (readonly [number, number, Cell])[] = [...sheet.grid.cells(from)];
  for (const [row, column] of found) changes.set(key(row, column), [row, column, null]);
  for (const [row, column, cell] of found) changes.set(key(row + rows, column + columns), [row + rows, column + columns, cell]);
  return putCells(index, sheet, [...changes.values()]);
}
