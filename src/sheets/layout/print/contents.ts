// What of a sheet is printed if nobody chose: from the first cell to the last that has something to see, a drawing's end
// included, and as far as text goes on over empty cells; without the pages in between that have nothing on them. One cell
// at the very end of a sheet makes millions of those, and so a page is painted to find out only if there is no other way.
import { type CellRange, MAX_COLUMNS, MAX_ROWS } from '../../grid.ts';
import type { Cell, CellFormat, ConditionalRule, Workbook } from '../../model.ts';
import { parseCell, parseRange, parseRanges } from '../../refs.ts';
import { paintCells } from '../cells.ts';
import { drawingsIn, placedDrawings } from '../drawings.ts';
import { cellsOf, type SheetEnvironment } from '../environment.ts';
import { columnAt, rangeRect, type SheetGeometry } from '../geometry.ts';
import { charactersWidth, lineOf } from '../line.ts';
import type { Look } from '../look.ts';
import { sideOf } from '../place.ts';
import { RangeIndex } from '../ranges.ts';
import { PIXEL } from '../sizes.ts';
import { mergesOf, viewOf } from '../view.ts';
import type { ShownPages } from './breaks.ts';

export interface Contents extends ShownPages {
  readonly range: CellRange | undefined;
}

const GOES_ON: ReadonlySet<Look['horizontal']> = new Set(['general', 'left', 'center', 'right']); // over the cells beside it
const ON_EMPTY: ReadonlySet<ConditionalRule['type']> = new Set(['formula', 'cell', 'text', 'blanks', 'noErrors']); // rules that may hold there
const LONG = 1000;                         // characters. Such text is not measured to the point
const LEANING = 16;                        // columns that slanted text may reach over

export function contentsOf(workbook: Workbook, index: number, geometry: SheetGeometry, environment: SheetEnvironment): Contents {
  const sheet = workbook.sheets[index]!, { grid } = sheet, { rows, columns, rtl } = geometry, cells = cellsOf(workbook, environment);
  const inRows = new Uint8Array(MAX_ROWS), inColumns = new Uint8Array(MAX_COLUMNS); // 1: there may be something in it
  const surely: CellRange[] = [], perhaps: CellRange[] = [];
  let bottom = -1, right = -1;
  const mark = (list: CellRange[], range: CellRange): void => {
    list.push(range);
    inRows.fill(1, Math.max(0, range.top), range.bottom + 1);
    inColumns.fill(1, Math.max(0, range.left), range.right + 1);
  };
  const extend = (range: Pick<CellRange, 'bottom' | 'right'>): void => {
    bottom = Math.max(bottom, range.bottom);
    right = Math.max(right, range.right);
  };

  const view = viewOf(workbook, index, grid.used ?? { top: 0, left: 0, bottom: 0, right: 0 }, environment), { looks } = view;
  const known = new Map<CellFormat | undefined, boolean>();
  const shows = (format: CellFormat | undefined): boolean => {
    let does = known.get(format);
    if (does === undefined) {
      const { fill, borders } = looks.of(looks.resolved(format));
      known.set(format, (does = fill !== undefined || borders !== undefined));
    }
    return does;
  };
  const valueAt = (row: number, column: number, { value, formula }: Cell) => (formula === undefined ? value : cells.value(index, row, column));
  const isSeen = (row: number, column: number, cell: Cell): boolean => {
    const value = valueAt(row, column, cell);
    return rows.size(row) > 0 && columns.size(column) > 0 && (value !== undefined && value !== '' || shows(cell.format));
  };

  // The columns that the text of a cell goes over, if they are more than its own.
  const reachOf = (row: number, column: number, value: string): CellRange | undefined => {
    const { look } = view.at(row, column);
    if (look.wrap || look.shrink || !GOES_ON.has(look.horizontal)) return undefined;
    const isFree = (at: number): boolean => at >= 0 && at < MAX_COLUMNS && view.isEmpty(row, at) && !view.isMerged(row, at);
    const side = sideOf({ value, look }), onward = side !== (rtl ? 'left' : 'right'), back = side !== (rtl ? 'right' : 'left');
    if (!(onward && isFree(column + 1)) && !(back && isFree(column - 1))) return undefined;
    const width = (value.length > LONG ? charactersWidth(value, look, looks.fonts) : lineOf(value, look, looks, view.options).width) + look.indent + 2 * PIXEL;
    const over = (width - columns.size(column)) / (side === 'center' ? 2 : 1);
    let from = column, to = column;
    if (onward) while (columns.end(to) < columns.end(column) + over && isFree(to + 1)) to++;
    if (back) while (columns.start(from) > columns.start(column) - over && isFree(from - 1)) from--;
    return from < to ? { top: row, left: from, bottom: row, right: to } : undefined;
  };

  for (const [row, column, cell] of grid.cells()) {
    const seen = isSeen(row, column, cell);
    if (seen) inRows[row] = inColumns[column] = 1;
    if (!seen && cell.formula === undefined) continue; // a formula counts whatever it gives
    if (rows.size(row)) bottom = Math.max(bottom, row);
    if (columns.size(column)) right = Math.max(right, column);
    const area = cell.dynamic ? cells.filled(index, row, column) : undefined;
    if (area) {
      mark(perhaps, area);
      extend(area);
    }
    const value = valueAt(row, column, cell);
    if (typeof value !== 'string' || !seen) continue;
    const { look } = view.at(row, column);
    if (look.rotation !== 0) mark(perhaps, { top: row, left: column - LEANING, bottom: row, right: column + LEANING });
    else if (look.horizontal === 'centerContinuous') mark(perhaps, { top: row, left: column, bottom: row, right: grid.used!.right });
    const reach = look.rotation === 0 ? reachOf(row, column, value) : undefined;
    if (reach) {
      mark(surely, reach);
      extend({ bottom: row, right: reach.right });
    }
  }
  // Merged cells count as far as they reach if there is something in them.
  if (sheet.merges?.length && bottom >= 0) {
    for (const { value } of mergesOf(sheet.merges).in({ top: 0, left: 0, bottom, right })) {
      mark(perhaps, value);
      extend({ bottom: rows.visible(value.bottom, -1) ?? 0, right: columns.visible(value.right, -1) ?? 0 });
    }
  }
  for (const { frame } of placedDrawings(sheet, geometry)) {
    const ends = [columnAt(geometry, frame.x + 0.01), columnAt(geometry, frame.x + frame.width - 0.01)];
    const area = { top: rows.at(frame.y), left: Math.min(...ends), bottom: rows.at(frame.y + frame.height - 0.01), right: Math.max(...ends) };
    mark(perhaps, area);
    extend(area);
  }
  for (const { lines } of sheet.sparklines ?? []) for (const { cell } of lines) {
    const at = parseCell(cell);
    if (!at) continue;
    mark(perhaps, { top: at.row, left: at.column, bottom: at.row, right: at.column });
    extend({ bottom: at.row, right: at.column });
  }

  // What gives cells a look that are not in the grid. It counts only where there is a page already.
  for (const { at, count, info } of grid.rowInfos) if (!info.hidden && info.format && shows(info.format)) mark(surely, { top: at, left: 0, bottom: at + count - 1, right: MAX_COLUMNS - 1 });
  for (const { at, count, info } of grid.columnInfos) if (!info.hidden && info.format && shows(info.format)) mark(surely, { top: 0, left: at, bottom: MAX_ROWS - 1, right: at + count - 1 });
  for (const { range } of [...sheet.tables ?? [], ...sheet.pivots ?? []]) {
    const area = parseRange(range);
    if (area) mark(perhaps, area);
  }
  for (const { rule, ranges } of sheet.conditions ?? []) if (ON_EMPTY.has(rule.type)) for (const range of parseRanges(ranges)) mark(perhaps, range);

  const sure = indexOf(surely), possible = indexOf(perhaps);
  const isIn = (marks: Uint8Array, from: number, to: number): boolean => {
    const at = marks.indexOf(1, from);
    return at >= 0 && at <= to;
  };
  return {
    range: bottom < 0 || right < 0 ? undefined : { top: 0, left: 0, bottom, right },
    hasRows: (from, to) => isIn(inRows, from, to),
    hasColumns: (from, to) => isIn(inColumns, from, to),
    hasPage(page) {
      if (sure.in(page).length || drawingsIn(sheet, geometry, rangeRect(geometry, page)).length) return true;
      for (const [row, column, cell] of grid.cells(page)) if (isSeen(row, column, cell)) return true;
      return possible.in(page).length > 0 && paintCells(workbook, index, page, environment, { pixel: 0, marks: false, gridLines: false }, geometry).length > 0;
    },
  };
}

const indexOf = (ranges: readonly CellRange[]): RangeIndex<undefined> => new RangeIndex(ranges.map((range) => ({ range, value: undefined })));
