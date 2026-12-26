// What is selected in a workbook, and what every command begins and ends with.
import type { Edit, Op, Path } from '../../core/document/op.ts';
import { isPlainObject } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import { NORMAL } from '../format.ts';
import type { Calculation } from '../formula/calculation.ts';
import { type Carried, type CellRange, type Grid, type GridEdit, MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import { cellsOf, type CellSource } from '../layout/environment.ts';
import { memoize } from '../layout/memo.ts';
import { mergeAt } from '../layout/merges.ts';
import type { Cell, CellFormat, Sheet, Workbook } from '../model.ts';
import { bounds, cellName, contains, intersection, parseCell, parseRange, parseRanges, rangesName, without } from '../refs.ts';

// Cells of one sheet. An editor keeps it on them when others insert rows or move the sheet.
export interface SheetSelection {
  readonly path: Path;                     // ['sheets', 2]
  readonly ranges: string;                 // 'B2:C9 E5'
  readonly active: string;                 // 'B2', in one of them
}

// Whether something is one that somebody else has sent: for `Presence`.
export function isSheetSelection(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  const { path, ranges, active } = value as Partial<SheetSelection>;
  return Array.isArray(path) && path.length === 2 && path[0] === 'sheets' && Number.isSafeInteger(path[1]) &&
    typeof ranges === 'string' && ranges.length < 10_000 && parseRanges(ranges).length > 0 && typeof active === 'string' && parseCell(active) !== undefined;
}

export type SheetCommand = Edit<SheetSelection>;

export interface Place {
  readonly row: number;
  readonly column: number;
}

// What commands need to know that is not in the workbook.
export interface EditContext {
  readonly calculation?: Calculation;      // absent: values are those of the file, and no formula is one that spills
  readonly locale?: string;                // of what is typed: 'de-DE'. Default 'en-US'
  readonly fonts?: Fonts;                  // for what conditional formats show, and for sizes that fit
  readonly now?: Date;                     // absent: that of the computer
}

export function select(sheet: number, ranges: string | CellRange | readonly CellRange[], active?: Place): SheetSelection {
  const all = typeof ranges === 'string' ? parseRanges(ranges) : 'top' in ranges ? [ranges] : ranges;
  if (!all.length) throw new RangeError(`No cells: '${String(ranges)}'`);
  const { row, column } = active ?? { row: all[0]!.top, column: all[0]!.left };
  return { path: ['sheets', sheet], ranges: rangesName(all), active: cellName(row, column) };
}

export interface Selected {
  readonly index: number;                  // of the sheet
  readonly sheet: Sheet;
  readonly path: Path;
  readonly ranges: readonly CellRange[];
  readonly active: Place;
}

export function selected({ sheets }: Workbook, { path, ranges, active }: SheetSelection): Selected {
  const index = path[1] as number, sheet = sheets[index];
  if (path[0] !== 'sheets' || !sheet) throw new RangeError(`There is no sheet ${path.join('/')}`);
  const place = parseCell(active) ?? { row: 0, column: 0 }, all = parseRanges(ranges);
  return { index, sheet, path: ['sheets', index], ranges: all.length ? all : [cellRange(place)], active: place };
}

export const nothing = (selection: SheetSelection): SheetCommand => ({ ops: [], selection });

export const valuesOf = (workbook: Workbook, { calculation }: EditContext): CellSource =>
  cellsOf(workbook, { ...(calculation && { cells: calculation }) });

// ---- ranges ----

export const cellRange = ({ row, column }: Place): CellRange => ({ top: row, left: column, bottom: row, right: column });
export const isIn = ({ top, left, bottom, right }: CellRange, row: number, column: number): boolean =>
  row >= top && row <= bottom && column >= left && column <= right;
export const heightOf = ({ top, bottom }: CellRange): number => bottom - top + 1;
export const widthOf = ({ left, right }: CellRange): number => right - left + 1;
export const isOneCell = ({ top, left, bottom, right }: CellRange): boolean => top === bottom && left === right;

// A range without the rows and columns after the last one in use: what there is to look at in a selection of whole columns.
export function usedPart({ grid }: Pick<Sheet, 'grid'>, range: CellRange): CellRange | undefined {
  const part = grid.used && intersection(range, grid.used);
  if (!part || heightOf(part) * widthOf(part) <= MOST) return part;
  // The last row may be in use only by how a cell there looks. What is in the cells counts then.
  let { top: bottom, left: right } = part;
  for (const [row, column, { value, formula }] of grid.cells(part)) {
    if (value === undefined && formula === undefined) continue;
    bottom = Math.max(bottom, row);
    right = Math.max(right, column);
  }
  return { ...part, bottom, right };
}

// What of a range is worth filling cell by cell: whole columns and rows only as far as the sheet is used.
export const filledPart = (sheet: Pick<Sheet, 'grid'>, range: CellRange): CellRange | undefined =>
  (heightOf(range) * widthOf(range) > MOST ? usedPart(sheet, range) : range);

// A sheet may be used down to its last row, and then whole columns are more cells than a browser has room for. Nothing is done rather
// than a part of it.
export const isTooMuch = (ranges: readonly CellRange[]): boolean =>
  ranges.reduce((sum, range) => sum + heightOf(range) * widthOf(range), 0) > 2 * MAX_ROWS;

// All cells of some ranges that can have something of their own: of merged cells the first one. None if it is too much.
export function placesIn(sheet: Sheet, ranges: readonly CellRange[]): (readonly [number, number])[] {
  const result: (readonly [number, number])[] = [], seen = new Set<string>();
  const parts = ranges.map((range) => filledPart(sheet, range) ?? cellRange({ row: range.top, column: range.left }));
  if (isTooMuch(parts)) return [];
  for (const { top, left, bottom, right } of parts) {
    for (let row = top; row <= bottom; row++) {
      for (let column = left; column <= right; column++) {
        const key = `${row}:${column}`;
        if (isCovered(sheet, row, column) || seen.has(key)) continue;
        seen.add(key);
        result.push([row, column]);
      }
    }
  }
  return result;
}
export const MOST = 1_000_000;             // cells of a selection that are filled one by one

// Under a merged cell, but not the one that is shown for all of it.
export function isCovered(sheet: Pick<Sheet, 'merges'>, row: number, column: number): boolean {
  const merge = mergeAt(sheet, row, column);
  return merge !== undefined && (merge.top !== row || merge.left !== column);
}

// ---- changing cells ----

export type CellChange = readonly [row: number, column: number, cell: Cell | null];

// Puts cells in their places, except those that are there already.
export function putCells(index: number, { grid }: Pick<Sheet, 'grid'>, changes: Iterable<CellChange>): Op[] {
  const isNew = ([row, column, cell]: CellChange): boolean => {
    const old = grid.cell(row, column);
    return cell !== old && !(cell && old && equal(cell, old)) &&
      (old !== undefined || (cell !== null && Object.values(cell).some((value) => value !== undefined)));
  };
  const cells = withoutSpilled(grid, Array.from(changes).filter(isNew));
  return cells.length ? [{ path: ['sheets', index, 'grid'], edit: { cells } satisfies GridEdit }] : [];
}

// The same, and where what is in the cells of a sheet was before.
export const carrying = (ops: readonly Op[], carried: readonly Carried[], index: number): Op[] =>
  ops.map((op) => ('edit' in op && op.path[1] === index && 'cells' in (op.edit as GridEdit) ? { ...op, edit: { ...op.edit as GridEdit, carried } } : op));

// The cells that a formula spills into have its results from when the file was saved, and only the `array` of the formula says
// that nobody typed them. So they go when the formula does; and when something else comes among them, the formula is as if it
// had just been entered.
function withoutSpilled(grid: Grid, changes: readonly CellChange[]): readonly CellChange[] {
  const around = bounds(changes.map(([row, column]) => cellRange({ row, column })));
  const spills = around ? filledIn(grid).spills.filter(({ area }) => intersection(area, around)) : [];
  if (!spills.length) return changes;
  const keyOf = (row: number, column: number): number => row * MAX_COLUMNS + column;
  const says = (a: Cell | null | undefined, b: Cell | null | undefined): boolean =>
    a?.formula === b?.formula && a?.value === b?.value && a?.array === b?.array;
  const cells = new Map(changes.map((change) => [keyOf(change[0], change[1]), change]));
  const isChanged = (row: number, column: number): boolean => {
    const change = cells.get(keyOf(row, column));
    return change !== undefined && !says(change[2], grid.cell(row, column));
  };
  for (const { row, column, area } of spills) {
    const isFew = changes.length < heightOf(area) * widthOf(area);
    if (!(isFew ? changes.some(([r, c]) => isIn(area, r, c) && isChanged(r, c)) : somewhere(area, isChanged))) continue;
    for (const [r, c, old] of grid.cells(area)) {
      const now = cells.has(keyOf(r, c)) ? cells.get(keyOf(r, c))![2] : old, isFormula = r === row && c === column;
      if (!now || !says(now, old) || (isFormula ? !now.dynamic : now.formula !== undefined)) continue;
      const { value: _, array: _array, format, ...rest } = now;
      cells.set(keyOf(r, c), [r, c, cellWith({ grid }, r, c, rest, format)]);
    }
  }
  return [...cells.values()];
}

function somewhere({ top, left, bottom, right }: CellRange, is: (row: number, column: number) => boolean): boolean {
  for (let row = top; row <= bottom; row++) for (let column = left; column <= right; column++) if (is(row, column)) return true;
  return false;
}

// The same for formulas whose cells are about to go different ways: moved without the others, a typed value beside their new
// place would be taken for a result.
export const unspill = (index: number, sheet: Pick<Sheet, 'grid'>, isMeant: (area: CellRange) => boolean): Op[] =>
  putCells(index, sheet, spillsOf(sheet).filter(({ area }) => isMeant(area)).map(({ row, column }) => {
    const { value: _, array: _array, ...cell } = sheet.grid.cell(row, column)!;
    return [row, column, cell];
  }));

// Says that a cell has no format of its own although its row or column has one.
export const PLAIN: CellFormat = { style: NORMAL };

// A cell with a format of its own, or without one. If its row or column has one, that has to be said, for a cell that has
// neither content nor format is not there at all and looks like them. A format that says nothing is none.
export function cellWith(
  { grid }: Pick<Sheet, 'grid'>, row: number, column: number, content: Omit<Cell, 'format'>, format: CellFormat | undefined,
): Cell | null {
  const isEmpty = Object.values(content).every((value) => value === undefined);
  const around = isEmpty ? grid.row(row)?.format ?? grid.column(column)?.format : undefined;
  const own = format && Object.keys(format).length ? format : around && PLAIN;
  return isEmpty && own === around ? null : { ...content, ...(own && { format: own }) };
}

// What a cell says, without how it looks.
export function contentOf(cell: Cell | undefined): Omit<Cell, 'format'> {
  if (!cell) return {};
  const { format: _, ...content } = cell;
  return content;
}

// What is only changed as a whole: pivot tables, and what array formulas and data tables fill. Those that spill are not
// among them.
export const wholesIn = ({ grid, pivots = [] }: Pick<Sheet, 'grid' | 'pivots'>): CellRange[] =>
  [...pivots.flatMap(({ range }) => parseRange(range) ?? []), ...filledIn(grid).wholes];

// Formulas that spill over more than their own cell, as the document has it.
export const spillsOf = ({ grid }: Pick<Sheet, 'grid'>): readonly Spill[] => filledIn(grid).spills;

interface Spill extends Place { readonly area: CellRange }
const filledIn = memoize((grid: Grid) => {
  const wholes: CellRange[] = [], spills: Spill[] = [];
  grid.eachFilling((row, column, { array, table, dynamic }) => {
    const text = array ?? table?.range, area = text === undefined ? undefined : parseRange(text);
    if (!area) return;
    if (!dynamic) wholes.push(area);
    else if (!isOneCell(area) && area.top === row && area.left === column) spills.push({ row, column, area });
  });
  return { wholes, spills };
});

// Whether these ranges have only a part of one.
export const cutsWhole = (sheet: Pick<Sheet, 'grid' | 'pivots'>, ranges: readonly CellRange[]): boolean =>
  wholesIn(sheet).some((area) => !ranges.some((range) => contains(range, area)) && ranges.some((range) => intersection(range, area)));
