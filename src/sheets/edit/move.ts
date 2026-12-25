// Cells, rows and columns that go somewhere else. Whatever refers to them follows.
import { applyAll, chain, type Op } from '../../core/document/op.ts';
import { MAX_COLUMNS, MAX_ROWS, type CellRange, type GridEdit } from '../grid.ts';
import type { ColumnInfo, RowInfo, Workbook } from '../model.ts';
import { contains, intersection, parseRange } from '../refs.ts';
import { shiftReferences } from '../shift.ts';
import { unmerge } from './attached.ts';
import { copy } from './clip.ts';
import { attach } from './paste.ts';
import { arraysIn, heightOf, nothing, putCells, select, selected, widthOf, type CellChange, type SheetCommand, type SheetSelection } from './selection.ts';
import { insertLines, deleteLines } from './structure.ts';
import { headerCells, tablesOf } from './table-cells.ts';

// Cut and paste: the first selected range goes to where `to` begins, over what is there. Nothing happens if a table, an
// array formula or merged cells would come apart.
export function moveCells(workbook: Workbook, selection: SheetSelection, to: SheetSelection): SheetCommand {
  const { index, sheet, ranges } = selected(workbook, selection), { index: target, sheet: other, ranges: [first] } = selected(workbook, to), range = ranges[0]!, { top: row, left: column } = first!;
  const area: CellRange = { top: row, left: column, bottom: row + heightOf(range) - 1, right: column + widthOf(range) - 1 }, isHere = index === target;
  if (ranges.length > 1 || area.bottom >= MAX_ROWS || area.right >= MAX_COLUMNS || (isHere && row === range.top && column === range.left)) return nothing(selection);
  const wholes = (one: typeof sheet): CellRange[] => [...arraysIn(one), ...tablesOf(one).map((table) => table.range), ...(one.pivots ?? []).flatMap((pivot) => parseRange(pivot.range) ?? [])];
  const isTorn = (whole: CellRange, by: CellRange): boolean => intersection(whole, by) !== undefined && !contains(by, whole);
  // In the data of a table cells may come and go like others.
  const isInData = (one: typeof sheet, by: CellRange): boolean => tablesOf(one).some(({ data }) => contains(data, by));
  if (wholes(sheet).some((whole) => isTorn(whole, range) && !isInData(sheet, range)) || wholes(other).some((whole) => isTorn(whole, area) && !isInData(other, area) && !(isHere && contains(range, whole)))) return nothing(selection);
  if ((sheet.merges ?? []).some((merge) => isTorn(parseRange(merge) ?? range, range))) return nothing(selection);
  if (!isHere && tablesOf(sheet).some((table) => contains(range, table.range))) return nothing(selection);

  const taken = new Map<number, CellChange>(), put = new Map<number, CellChange>(), key = (r: number, c: number): number => r * MAX_COLUMNS + c;
  for (const [r, c] of other.grid.cells(area)) put.set(key(r, c), [r, c, null]);
  for (const [r, c] of sheet.grid.cells(range)) (isHere ? put : taken).set(key(r, c), [r, c, null]);
  for (const [r, c, cell] of sheet.grid.cells(range)) put.set(key(r + row - range.top, c + column - range.left), [r + row - range.top, c + column - range.left, cell]);
  const cells = [...putCells(index, sheet, taken.values()), ...putCells(target, other, put.values())], edit = { move: range, to: { row, column, ...(!isHere && { sheet: other.id }) } };
  const clip = isHere ? undefined : copy(workbook, selection)!, attached = { merges: true, conditions: true, validations: true, links: true, comments: true };
  const { ops } = chain(workbook, selection,
    // Merges that are pasted over in part do not go by themselves.
    () => ({ ops: unmerge(target, { ...other, merges: other.merges?.map((merge) => (isHere && contains(range, parseRange(merge)!) ? '' : merge)) ?? [] }, [area]), selection }),
    (book) => ({ ops: [...cells, ...shiftReferences(book, sheet.id, edit), ...widthsOf(workbook, index, target, range, area)], selection }),
    // In another sheet, what is attached to the cells is new.
    (book) => ({ ops: clip ? attach(book, target, clip, [{ row, column }], [area], attached) : [], selection }),
    (book) => ({ ops: putCells(target, book.sheets[target]!, tablesOf(book.sheets[target]!).flatMap((table) => headerCells(book.sheets[target]!, table))), selection }));
  return { ops, selection: select(target, area) };
}

// Whole columns take their widths along, whole rows their heights.
function widthsOf(workbook: Workbook, from: number, to: number, range: CellRange, area: CellRange): Op[] {
  const { grid } = workbook.sheets[from]!, path = ['sheets', to, 'grid'], ops: Op[] = [], isColumns = heightOf(range) === MAX_ROWS;
  if (!isColumns && widthOf(range) !== MAX_COLUMNS) return ops;
  const [first, last, start] = isColumns ? [range.left, range.right, area.left] : [range.top, range.bottom, area.top];
  for (let i = first; i <= last; i++) {
    const info: RowInfo & ColumnInfo = (isColumns ? grid.column(i) : grid.row(i)) ?? {}, none = isColumns ? { width: null, custom: null, format: null, hidden: null } : { height: null, custom: null, format: null, hidden: null };
    ops.push({ path, edit: (isColumns ? { columns: { ...none, ...info }, at: start + i - first, count: 1 } : { rows: { ...none, ...info }, at: start + i - first, count: 1 }) as GridEdit });
  }
  return ops;
}

// Rows or columns that are dragged between others, or cut and inserted there: before row or column `before`.
export function moveLines(workbook: Workbook, selection: SheetSelection, axis: 'rows' | 'columns', before: number): SheetCommand {
  const { index, ranges } = selected(workbook, selection), isRows = axis === 'rows', [first, last] = isRows ? [ranges[0]!.top, ranges[0]!.bottom] : [ranges[0]!.left, ranges[0]!.right], count = last - first + 1;
  if (ranges.length > 1 || (before >= first && before <= last + 1)) return nothing(selection);
  const lines = (from: number): SheetSelection => select(index, isRows ? { top: from, bottom: from + count - 1, left: 0, right: MAX_COLUMNS - 1 } : { left: from, right: from + count - 1, top: 0, bottom: MAX_ROWS - 1 });
  const from = before <= first ? first + count : first;
  let book = workbook;
  const ops: Op[] = [];
  for (const step of [(now: Workbook) => insertLines(now, lines(before), axis), (now: Workbook) => moveCells(now, lines(from), lines(before)), (now: Workbook) => deleteLines(now, lines(from), axis)]) {
    const { ops: next } = step(book);
    if (!next.length) return nothing(selection); // one of them cannot be done
    ops.push(...next);
    book = applyAll(book, next);
  }
  return { ops, selection: lines(before <= first ? before : before - count) };
}
