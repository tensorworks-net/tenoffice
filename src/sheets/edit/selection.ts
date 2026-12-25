// What is selected in a workbook, and what every command begins and ends with.
import type { Edit, Op, Path } from '../../core/document/op.ts';
import { equal } from '../../core/equal.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import { NORMAL } from '../format.ts';
import type { Calculation } from '../formula/calculation.ts';
import type { CellRange, GridEdit } from '../grid.ts';
import { cellsOf, type CellSource } from '../layout/environment.ts';
import { mergeAt } from '../layout/view.ts';
import type { Cell, CellFormat, Sheet, Workbook } from '../model.ts';
import { cellName, contains, intersection, parseCell, parseRange, parseRanges, rangesName, without } from '../refs.ts';

// Cells of one sheet. An editor keeps it on them when others insert rows or move the sheet.
export interface SheetSelection {
  readonly path: Path;                     // ['sheets', 2]
  readonly ranges: string;                 // 'B2:C9 E5'
  readonly active: string;                 // 'B2', in one of them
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

// The parts of a range that are in no other: from [B1:B9, A5:C5] the second gives A5 and C5.
export function apart(ranges: readonly CellRange[]): CellRange[] {
  const result: CellRange[] = [];
  for (const range of ranges) {
    result.push(...result.reduce<CellRange[]>((parts, hole) => parts.flatMap((part) => without(part, hole)), [range]));
  }
  return result;
}

// A range without the rows and columns after the last one in use: what there is to look at in a selection of whole columns.
export const usedPart = ({ grid }: Pick<Sheet, 'grid'>, range: CellRange): CellRange | undefined =>
  grid.used && intersection(range, grid.used);

// What of a range is worth filling cell by cell: whole columns and rows only as far as the sheet is used.
export const filledPart = (sheet: Pick<Sheet, 'grid'>, range: CellRange): CellRange | undefined =>
  (heightOf(range) * widthOf(range) > MOST ? usedPart(sheet, range) : range);

// All cells of some ranges that can have something of their own: of merged cells the first one.
export function placesIn(sheet: Sheet, ranges: readonly CellRange[]): (readonly [number, number])[] {
  const result: (readonly [number, number])[] = [], seen = new Set<string>();
  for (const range of ranges) {
    const { top, left, bottom, right } = filledPart(sheet, range) ?? cellRange({ row: range.top, column: range.left });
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
  const cells = Array.from(changes).filter(([row, column, cell]) => {
    const old = grid.cell(row, column);
    return cell !== old && !(cell && old && equal(cell, old)) &&
      (old !== undefined || (cell !== null && Object.values(cell).some((value) => value !== undefined)));
  });
  return cells.length ? [{ path: ['sheets', index, 'grid'], edit: { cells } satisfies GridEdit }] : [];
}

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
export function wholesIn({ grid, pivots = [] }: Pick<Sheet, 'grid' | 'pivots'>): CellRange[] {
  const found = pivots.flatMap(({ range }) => parseRange(range) ?? []);
  grid.eachFormula((_row, _column, { array, table, dynamic }) => {
    const text = dynamic ? undefined : array ?? table?.range, area = text === undefined ? undefined : parseRange(text);
    if (area) found.push(area);
  });
  return found;
}

// Whether these ranges have only a part of one.
export const cutsWhole = (sheet: Pick<Sheet, 'grid' | 'pivots'>, ranges: readonly CellRange[]): boolean =>
  wholesIn(sheet).some((area) => !ranges.some((range) => contains(range, area)) && ranges.some((range) => intersection(range, area)));
