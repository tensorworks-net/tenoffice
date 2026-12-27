// Cells, rows and columns that go somewhere else. Whatever refers to them follows.
import { applyAll, chain, type Op, type Path } from '../../core/document/op.ts';
import { append } from '../../core/lists.ts';
import { isEmpty } from '../../core/text/text.ts';
import { MAX_COLUMNS, MAX_ROWS, type CellRange, type Grid, type GridEdit } from '../grid.ts';
import type { Workbook } from '../model.ts';
import { contains, intersection, parseRange, without } from '../refs.ts';
import { shiftReferences } from '../shift.ts';
import { cutLinks, unmerge } from './attached.ts';
import type { CellClip } from './clip.ts';
import { infoAt, limitOf, LineEdits, linesOf, wholeLines, type Axis } from './lines.ts';
import { attach } from './paste.ts';
import {
  carrying, heightOf, nothing, putCells, select, selected, unspill, wholesIn, widthOf, type CellChange, type SheetCommand,
  type SheetSelection,
} from './selection.ts';
import { deletePieces, insertLines } from './structure.ts';
import { headerCells, tablesOf } from './table-cells.ts';

// Cut and paste: the first selected range goes to where `to` begins, over what is there. Nothing happens if a table, an
// array formula or merged cells would come apart.
export function moveCells(workbook: Workbook, selection: SheetSelection, to: SheetSelection): SheetCommand {
  const { index, sheet, ranges } = selected(workbook, selection);
  const { index: target, sheet: other, ranges: [first] } = selected(workbook, to), range = ranges[0]!;
  const { top: row, left: column } = first!;
  const area: CellRange = { top: row, left: column, bottom: row + heightOf(range) - 1, right: column + widthOf(range) - 1 };
  const isHere = index === target;
  if (ranges.length > 1 || area.bottom >= MAX_ROWS || area.right >= MAX_COLUMNS || (isHere && row === range.top && column === range.left)) {
    return nothing(selection);
  }
  const wholes = (one: typeof sheet): CellRange[] => [...wholesIn(one), ...tablesOf(one).map((table) => table.range)];
  const isTorn = (whole: CellRange, by: CellRange): boolean => intersection(whole, by) !== undefined && !contains(by, whole);
  // In the data of a table cells may come and go like others.
  const isInData = (one: typeof sheet, by: CellRange): boolean => tablesOf(one).some(({ data }) => contains(data, by));
  if (
    wholes(sheet).some((whole) => isTorn(whole, range) && !isInData(sheet, range)) ||
    wholes(other).some((whole) => isTorn(whole, area) && !isInData(other, area) && !(isHere && contains(range, whole)))
  ) return nothing(selection);
  if ((sheet.merges ?? []).some((merge) => isTorn(parseRange(merge) ?? range, range))) return nothing(selection);
  if (!isHere && tablesOf(sheet).some((table) => contains(range, table.range))) return nothing(selection);

  const isSplit = (one: CellRange, by: CellRange): boolean => intersection(one, by) !== undefined && !(isHere && contains(range, one));
  const spilling = isHere ? unspill(index, sheet, (one) => isSplit(one, range) || isSplit(one, area)) : [
    ...unspill(index, sheet, (one) => intersection(one, range) !== undefined && !contains(range, one)),
    ...unspill(target, other, (one) => isSplit(one, area)),
  ];
  if (spilling.length) return chain(workbook, selection, () => ({ ops: spilling, selection }), (book) => moveCells(book, selection, to));

  const taken = new Map<number, CellChange>(), put = new Map<number, CellChange>();
  const key = (r: number, c: number): number => r * MAX_COLUMNS + c;
  for (const [r, c] of other.grid.cells(area)) put.set(key(r, c), [r, c, null]);
  for (const [r, c] of sheet.grid.cells(range)) (isHere ? put : taken).set(key(r, c), [r, c, null]);
  for (const [r, c, cell] of sheet.grid.cells(range)) {
    put.set(key(r + row - range.top, c + column - range.left), [r + row - range.top, c + column - range.left, cell]);
  }
  const puts = [...putCells(index, sheet, taken.values()), ...putCells(target, other, put.values())];
  // Where nothing was is an even exchange.
  const isExchange = isHere && !intersection(range, area) && [...other.grid.cells(area)].every(([, , { format, ...content }]) => isEmpty(content));
  const carried = stretchesIn(sheet.grid, range).flatMap(([top, bottom]) => {
    const from = { ...range, top, bottom }, to = { ...area, top: top + row - range.top, bottom: bottom + row - range.top };
    return [{ from, to: { row: to.top, column } }, { from: to, to: { row: top, column: range.left } }];
  });
  const edit = { move: range, to: { row, column, ...(!isHere && { sheet: other.id }) } };
  // The cells and what follows from it, so that a formula is written once.
  const cells = (book: Workbook): Op[] => {
    const all = inOne([...puts, ...shiftReferences(book, sheet.id, edit)]);
    return isExchange ? carrying(all, carried, index) : all;
  };
  // Cut moves the whole rectangle, including the filtered rows. Its attachments must keep the same offsets.
  const clip: CellClip | undefined = isHere ? undefined : {
    workbook, sheet: index, rows: [[range.top, range.bottom]], columns: [[range.left, range.right]], results: new Map(), filled: [],
  };
  const attached = { merges: true, conditions: true, validations: true, links: true, comments: true };
  const { ops } = chain(workbook, selection,
    // Merges and links that are pasted over in part do not go by themselves. What moves is not pasted over.
    () => {
      const over = isHere ? without(area, range) : [area];
      return { ops: [...unmerge(target, other, over), ...cutLinks(target, other, over)], selection };
    },
    (book) => ({ ops: [...cells(book), ...widthsOf(workbook, index, target, range, area)], selection }),
    // In another sheet, what is attached to the cells is new.
    (book) => ({ ops: clip ? attach(book, target, clip, [{ row, column }], [area], attached) : [], selection }),
    ({ sheets: { [target]: now } }) =>
      ({ ops: putCells(target, now!, tablesOf(now!).flatMap((table) => headerCells(now!, table))), selection }));
  return { ops, selection: select(target, area) };
}

// The rows of a range that are near one with something in it, for there others may be writing. Not all: each is carried by itself, and
// one cell in the last row of a sheet would make a million of them, which no browser gets done.
function stretchesIn(grid: Grid, { top, bottom }: CellRange): (readonly [top: number, bottom: number])[] {
  const all: [number, number][] = [[top, top]];
  grid.scan((row) => {
    if (row < top || row > bottom) return;
    const last = all.at(-1)!, end = Math.min(row + NEAR, bottom);
    if (row > last[1] + 1) all.push([row, end]);
    else last[1] = end;
  });
  return all;
}
const NEAR = 500;

// With all that is done to the cells of a sheet in one edit.
function inOne(ops: readonly Op[]): Op[] {
  const sheets = new Map<string, { readonly path: Path; readonly cells: Map<number, CellChange> }>(), others: Op[] = [];
  for (const op of ops) {
    const cells = 'edit' in op && 'cells' in (op.edit as GridEdit) ? (op.edit as { readonly cells: readonly CellChange[] }).cells : undefined, name = op.path.join('/');
    if (!cells) others.push(op);
    else if (!sheets.has(name)) sheets.set(name, { path: op.path, cells: new Map() });
    for (const cell of cells ?? []) sheets.get(name)!.cells.set(cell[0] * MAX_COLUMNS + cell[1], cell);
  }
  return [...Array.from(sheets.values(), ({ path, cells }): Op => ({ path, edit: { cells: [...cells.values()] } satisfies GridEdit })), ...others];
}

// Whole columns take their widths along, whole rows their heights.
function widthsOf(workbook: Workbook, from: number, to: number, range: CellRange, area: CellRange): Op[] {
  const { grid } = workbook.sheets[from]!, isColumns = heightOf(range) === MAX_ROWS;
  if (!isColumns && widthOf(range) !== MAX_COLUMNS) return [];
  const axis = isColumns ? 'columns' : 'rows', edits = new LineEdits(axis);
  const [first, last, start] = isColumns ? [range.left, range.right, area.left] : [range.top, range.bottom, area.top];
  for (let i = first; i <= last; i++) {
    const none = { [isColumns ? 'width' : 'height']: null, custom: null, format: null, hidden: null };
    edits.add(start + i - first, 1, { ...none, ...infoAt(grid, axis, i) });
  }
  return edits.ops(to);
}

// Rows or columns that are dragged between others, or cut and inserted there: before row or column `before`.
export function moveLines(workbook: Workbook, selection: SheetSelection, axis: Axis, before: number): SheetCommand {
  const { index, ranges } = selected(workbook, selection), [first, last] = linesOf(axis, ranges[0]!), count = last - first + 1;
  if (!Number.isInteger(before) || before < 0 || before + count > limitOf(axis)) return nothing(selection);
  if (ranges.length > 1 || (before >= first && before <= last + 1)) return nothing(selection);
  const lines = (from: number): SheetSelection => select(index, wholeLines(axis, from, from + count - 1));
  const from = before <= first ? first + count : first;
  let book = workbook;
  const ops: Op[] = [];
  const steps = [
    (now: Workbook) => insertLines(now, lines(before), axis),
    (now: Workbook) => moveCells(now, lines(from), lines(before)),
    (now: Workbook) => ({ ops: deletePieces(now, index, axis, [[from, from + count - 1]]) ?? [] }),
  ];
  for (const step of steps) {
    const { ops: next } = step(book);
    if (!next.length) return nothing(selection); // one of them cannot be done
    append(ops, next);
    book = applyAll(book, next);
  }
  return { ops, selection: lines(before <= first ? before : before - count) };
}
