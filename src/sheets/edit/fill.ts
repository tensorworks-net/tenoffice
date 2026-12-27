// Filling cells with what stands beside them: copies, or a series that goes on.
import { applyAll, chain } from '../../core/document/op.ts';
import { formatOf, resolveFormat } from '../format.ts';
import { round15 } from '../formula/coerce.ts';
import { copier } from '../formula/rewrite.ts';
import { NUM } from '../formula/values.ts';
import { MAX_COLUMNS, MAX_ROWS, type CellRange } from '../grid.ts';
import { plainValue } from '../layout/environment.ts';
import type { Scalar, Sheet, Workbook } from '../model.ts';
import { contains, intersection, parseRanges } from '../refs.ts';
import { cut } from '../stretches.ts';
import { copy, keyOf } from './clip.ts';
import { infoAt, LineEdits } from './lines.ts';
import { attach, FILL } from './paste.ts';
import {
  cellWith, contentOf, cutsWhole, filledPart, heightOf, isCovered, isIn, isOneCell, isTooMuch, MOST, nothing, putCells, select, selected, usedPart,
  valuesOf, wholesIn, widthOf, type CellChange, type EditContext, type Place, type SheetCommand, type SheetSelection,
} from './selection.ts';
import { continued, later, type DateUnit, type SeriesCell, type SeriesOptions } from './series.ts';
import { withTables } from './table-cells.ts';
import { isFiltered, visible } from './visible.ts';

export type Side = 'down' | 'right' | 'up' | 'left';

// A series can overflow in the middle of a range. Excel fills the remaining places with #NUM!.
const seriesValue = (value: Scalar): Scalar => typeof value === 'number' && !Number.isFinite(value) ? NUM : value;

// Copies the first row of each range into the others (Ctrl+D), or the last one upwards, or columns. A range that is only
// one row high gets the row before it. Rows that a filter hides neither give nor get anything.
export function fill(workbook: Workbook, selection: SheetSelection, side: Side = 'down'): SheetCommand {
  const { index, sheet, ranges } = selected(workbook, selection), isHidden = isFiltered(sheet), { used } = sheet.grid;
  const isDown = side === 'down' || side === 'up', isForward = side === 'down' || side === 'right';
  if (!used) return nothing(selection);
  // Formatting most of a neighboring column can leave a format-only cell in the very last row.
  // For a fill of nearly a million rows, count content anywhere but formats only in the columns being filled.
  let lastValue = 0, lastFormat: number[] | undefined;
  const usedBottom = (range: CellRange): number => {
    if (!isDown || used.bottom < MOST || range.bottom - range.top < MOST || hasLineFormat(sheet, range)) return used.bottom;
    if (!lastFormat) {
      const formats: number[] = [];
      sheet.grid.scan((row, column, value, _, formula) => {
        if (value !== undefined || formula !== undefined) lastValue = row;
        else formats[column] = row;
      });
      lastFormat = formats;
    }
    let end = lastValue;
    for (let column = range.left; column <= range.right; column++) end = Math.max(end, lastFormat[column] ?? 0);
    return end;
  };
  return chain(workbook, selection, ...ranges.map((range) => (book: Workbook) => {
    // What goes to the end of the sheet, or nearly, is filled as far as that is used. Backwards, the first blank line is like the last.
    const upTo = (first: number, last: number, limit: number, end: number): number =>
      (last < limit - 1 && last - first < MOST ? last : Math.min(last, Math.max(first, end) + (isForward ? 0 : 1)));
    const { top, left } = range, bottom = upTo(top, range.bottom, MAX_ROWS, usedBottom(range));
    const right = upTo(left, range.right, MAX_COLUMNS, used.right);
    const [first, last] = isDown ? [top, bottom] : [left, right], isThin = isDown ? range.top === range.bottom : first === last;
    let from = isForward ? (isThin ? first - 1 : first) : isThin ? last + 1 : last;
    while (isDown && isHidden(from)) from += isForward === isThin ? -1 : 1;
    if (from < 0 || from >= (isDown ? MAX_ROWS : MAX_COLUMNS)) return nothing(selection);
    const isWhole = (isDown ? widthOf(range) : heightOf(range)) === (isDown ? MAX_COLUMNS : MAX_ROWS);
    const across = isWhole ? range : { ...range, bottom, right };
    const lines = (a: number, b: number): CellRange => (isDown ? { ...across, top: a, bottom: b } : { ...across, left: a, right: b });
    const to = isForward ? lines(from, Math.max(from, last)) : lines(Math.min(from, first), from);
    return { ops: fillTo(book, select(index, lines(from, from)), to, { how: 'copy' }).ops, selection };
  }));
}

export interface FillOptions extends SeriesOptions {
  readonly only?: 'formats' | 'contents';
}

// What the handle at the corner of a selection does when it is dragged: `to` is the selected range and the cells to fill,
// all together. Back into the selection, it clears what is no longer in it.
export function fillTo(workbook: Workbook, selection: SheetSelection, to: CellRange, options: FillOptions = {}): SheetCommand {
  const { index, sheet, ranges } = selected(workbook, selection), source = ranges[0]!, now = select(index, to);
  const { date1904 = false } = workbook.calculation;
  if (ranges.length > 1) return nothing(selection);
  if (contains(source, to)) return fillBack(workbook, selection, source, to);
  const isDown = to.left === source.left && to.right === source.right, isForward = isDown ? to.top === source.top : to.left === source.left;
  // It goes on in one direction only.
  const isOneWay = isDown || (to.top === source.top && to.bottom === source.bottom);
  const isWhole = isForward || (isDown ? to.bottom === source.bottom : to.right === source.right);
  if (!contains(to, source) || !isOneWay || !isWhole) return nothing(selection);
  const area = isDown
    ? { ...to, ...(isForward ? { top: source.bottom + 1 } : { bottom: source.top - 1 }) }
    : { ...to, ...(isForward ? { left: source.right + 1 } : { right: source.left - 1 }) };
  const skips = isFiltered(sheet), areas = visibleParts(sheet, area);
  if (!areas.length || (options.only !== 'formats' && cutsWhole(sheet, areas))) return nothing(selection);
  if (empty(sheet, to)) return nothing({ ...now, active: selection.active });

  const size = isDown ? heightOf(source) : widthOf(source), start = isDown ? source.top : source.left;
  if (size > MOST) return nothing(selection); // as good as a whole column, behind which there is nothing to fill
  const cells: CellChange[] = [], copiers = new Map<string, ReturnType<typeof copier>>();
  const [first, last] = isDown ? [area.top, area.bottom] : [area.left, area.right];
  const whole = (isDown ? widthOf(source) : heightOf(source)) === (isDown ? MAX_COLUMNS : MAX_ROWS);
  // Of whole columns and rows, as far as there is anything.
  const part = whole ? usedPart(sheet, source) : filledPart(sheet, source);
  const lines = !part ? [0, -1] as const : isDown ? [part.left, part.right] as const : [part.top, part.bottom] as const;
  if (part && isTooMuch([{ ...area, ...(isDown ? { left: lines[0], right: lines[1] } : { top: lines[0], bottom: lines[1] }) }])) return nothing(selection);
  const all = Array.from({ length: size }, (_, i) => start + i), origins = isDown ? all.filter((row) => !skips(row)) : all;
  const count = origins.length, length = isDown ? areas.reduce((n, part) => n + heightOf(part), 0) : widthOf(area);
  if (!count) return nothing(selection);
  const originAt = (offset: number): number => origins[((offset % count) + count) % count]!;
  const axis = isDown ? 'rows' : 'columns', formats = new LineEdits(axis);
  let position = isForward ? 0 : -length;
  if (whole && options.only !== 'contents') for (let at = first; at <= last; at++) {
    if (isDown && skips(at)) continue;
    const origin = originAt(position++);
    formats.add(at, 1, { format: infoAt(sheet.grid, axis, origin)?.format ?? null });
  }
  const infos = formats.ops(index), target = applyAll(workbook, infos).sheets[index]!;
  const place = (line: number, along: number): Place => (isDown ? { row: along, column: line } : { row: line, column: along });
  const blank = !whole && !options.only && part && contains(part, source) && empty(sheet, source) && !hasLineFormat(sheet, area);
  if (!blank) for (let line = lines[0]; line <= lines[1]; line++) {
    if (!isDown && skips(line)) continue;
    const from = origins.map((origin): SeriesCell => {
      const { row, column } = place(line, origin), cell = sheet.grid.cell(row, column);
      const value = cell?.formula === undefined ? plainValue(cell?.value) : undefined;
      const { number } = resolveFormat(workbook, formatOf(sheet, row, column));
      return { ...(value !== undefined && { value }), ...(number !== undefined && { number }) };
    });
    const at = continued(from, { ...options, date1904 });
    let offset = isForward ? count - 1 : 0;
    for (let along = isForward ? first : last; along >= first && along <= last; along += isForward ? 1 : -1) {
      const { row, column } = place(line, along);
      if (isDown && skips(row)) continue;
      offset += isForward ? 1 : -1;
      const origin = place(line, originAt(offset));
      const cell = sheet.grid.cell(origin.row, origin.column);
      const { array: _, dynamic, formula, ...content } = contentOf(cell);
      const value = formula === undefined ? at(offset) : undefined, had = sheet.grid.cell(row, column);
      let write = formula === undefined ? undefined : copiers.get(formula);
      if (formula !== undefined && !write) copiers.set(formula, (write = copier(formula)));
      const says = write ? { formula: write(row - origin.row, column - origin.column), ...(dynamic && { dynamic }) }
        : value === undefined ? content
        : { value: seriesValue(value) };
      const looks = options.only === 'contents' ? { row, column } : origin;
      const now = options.only === 'formats' ? contentOf(had) : says;
      cells.push([row, column, cellWith(target, row, column, now, formatOf(sheet, looks.row, looks.column))]);
    }
  }
  // Conditions, validations and merges are repeated as the cells are.
  const places: Place[] = [], clip = copy(workbook, select(index, source))!;
  let rows = clip.rows;
  if (blank) {
    // A plain blank erases only stored cells. There is nothing to repeat, but attach still clears rules and merges.
    for (const part of areas) for (const [row, column] of sheet.grid.cells(part)) cells.push([row, column, null]);
  } else if (isDown && length !== heightOf(area)) {
    rows = repeatedRows(areas, originAt, isForward ? 0 : -length);
    places.push({ row: areas[0]!.top, column: source.left });
  } else {
    // Across the sheet each source row keeps its place. Only the visible parts of the target are changed.
    if (!isDown) rows = [[source.top, source.bottom]];
    for (let along = isForward ? first : start - count; isForward ? along <= last : along > first - count; along += isForward ? count : -count) {
      places.push(isDown ? { row: along, column: source.left } : { row: source.top, column: along });
    }
  }
  const { ops } = chain(workbook, selection,
    () => ({ ops: [...infos, ...putCells(index, target, cells)], selection }),
    (book) => ({ ops: options.only === 'contents' ? [] : attach(book, index, { ...clip, rows }, places, areas, FILL), selection }));
  return { ...withTables(workbook, index, { ops, selection }), selection: { ...now, active: selection.active } };
}

// The visible rows take successive rows of the source. Keep gaps between them in the copy so the rules land on the
// same rows as the values. The gaps themselves are outside the areas given to attach.
function repeatedRows(areas: readonly CellRange[], originAt: (offset: number) => number, offset: number): [number, number][] {
  const rows: [number, number][] = [];
  let next = areas[0]!.top;
  for (const { top, bottom } of areas) {
    if (next < top) rows.push([next, top - 1]);
    for (let row = top; row <= bottom; row++) {
      const from = originAt(offset++), last = rows.at(-1);
      if (last && last[1] + 1 === from) last[1] = from;
      else rows.push([from, from]);
    }
    next = bottom + 1;
  }
  return rows;
}

// Another column can be used right down to the last row. That need not mean a million copies of an empty cell here.
function empty(sheet: Sheet, range: CellRange): boolean {
  const { grid, merges, conditions, validations } = sheet;
  if (!grid.cells(range).next().done || hasLineFormat(sheet, range)) return false;
  const reaches = (ranges: string): boolean => parseRanges(ranges).some((area) => intersection(area, range));
  return !merges?.some(reaches) && !conditions?.some(({ ranges }) => reaches(ranges)) && !validations?.some(({ ranges }) => reaches(ranges));
}

const hasLineFormat = ({ grid }: Sheet, range: CellRange): boolean =>
  cut(grid.rowInfos, range.top, range.bottom + 1).some(({ info }) => info.format) ||
  cut(grid.columnInfos, range.left, range.right + 1).some(({ info }) => info.format);

const visibleParts = (sheet: Sheet, area: CellRange): CellRange[] =>
  visible(sheet, [area.top, area.bottom]).map(([top, bottom]) => ({ ...area, top, bottom }));

function fillBack(workbook: Workbook, selection: SheetSelection, source: CellRange, to: CellRange): SheetCommand {
  const { index, sheet } = selected(workbook, selection);
  if (to.bottom === source.bottom && to.right === source.right) return nothing(selection);
  const gone = to.bottom < source.bottom ? { ...source, top: to.bottom + 1 } : { ...source, left: to.right + 1 };
  const areas = visibleParts(sheet, gone);
  if (!areas.length || cutsWhole(sheet, areas)) return nothing(selection);
  const cells: CellChange[] = [];
  for (const area of areas) for (const [row, column, { format }] of sheet.grid.cells(area)) {
    cells.push([row, column, cellWith(sheet, row, column, {}, format)]);
  }
  return {
    ...withTables(workbook, index, { ops: putCells(index, sheet, cells), selection }),
    selection: { ...select(index, to), active: selection.active },
  };
}

// How far a double click on the handle fills: down to where the column beside the selection ends.
export function fillExtent(workbook: Workbook, selection: SheetSelection, context: EditContext = {}): CellRange | undefined {
  const { index, ranges } = selected(workbook, selection), range = ranges[0]!, values = valuesOf(workbook, context);
  const has = (row: number, column: number): boolean =>
    row < MAX_ROWS && column >= 0 && column < MAX_COLUMNS && (values.value(index, row, column) ?? '') !== '';
  const beside = [range.left - 1, range.right + 1].find((column) => has(range.bottom, column) && has(range.bottom + 1, column));
  if (beside === undefined) return undefined;
  let { bottom } = range;
  while (has(bottom + 1, beside)) bottom++;
  return { ...range, bottom };
}

// ---- the dialog ----

export interface SeriesRule {
  readonly type: 'linear' | 'growth' | DateUnit;
  readonly step?: number;                  // default 1; for growth, 2
  readonly stop?: number;                  // no value goes beyond it
  readonly byRow?: boolean;                // default: along the longer side
}

// Goes on from the first cell of each selected column, or row, by a rule. Whole columns need a `stop` to go on after the last
// used row.
export function fillSeries(
  workbook: Workbook, selection: SheetSelection, { type, step = type === 'growth' ? 2 : 1, stop, byRow }: SeriesRule,
): SheetCommand {
  const { index, sheet, ranges } = selected(workbook, selection), { date1904 = false } = workbook.calculation, cells: CellChange[] = [];
  const skips = isFiltered(sheet);
  if (cutsWhole(sheet, ranges)) return nothing(selection);
  for (const whole of ranges) {
    const { bottom, right } = (stop === undefined ? filledPart(sheet, whole) : whole) ?? whole, range = { ...whole, bottom, right };
    const isRow = byRow ?? widthOf(whole) > heightOf(whole), count = isRow ? widthOf(range) : heightOf(range);
    const lines = isRow ? heightOf(range) : widthOf(range);
    for (let line = 0; line < lines; line++) {
      const place = (i: number): Place =>
        (isRow ? { row: range.top + line, column: range.left + i } : { row: range.top + i, column: range.left + line });
      const start = place(0), first = sheet.grid.cell(start.row, start.column)?.value, format = formatOf(sheet, start.row, start.column);
      if (typeof first !== 'number' || skips(start.row)) continue;
      // A growth series with a stop must approach it without changing sign. Doubling a negative
      // number goes down, halving it goes up.
      if (type === 'growth' && stop !== undefined && (step <= 0 || step === 1 || !first || Math.sign(first) !== Math.sign(stop))) continue;
      const isDownward = type === 'growth' ? (step < 1) !== (first < 0) : step < 0;
      for (let at = 1, i = 0; at < count; at++) {
        const { row, column } = place(at);
        if (skips(row)) continue;
        i++;
        const value = type === 'linear' ? round15(first + i * step)
          : type === 'growth' ? round15(first * step ** i)
          : later(first, i * step, type, date1904);
        if (stop !== undefined && (isDownward ? value < stop : value > stop)) break;
        if (!isCovered(sheet, row, column)) cells.push([row, column, cellWith(sheet, row, column, { value: seriesValue(value) }, format)]);
      }
    }
  }
  if (cutsSeries(sheet, ranges, cells)) return nothing(selection);
  return withTables(workbook, index, { ops: putCells(index, sheet, cells), selection });
}

// Even a selection around a whole array can leave out its first cell, filtered rows or everything beyond a stop.
function cutsSeries(sheet: Sheet, ranges: readonly CellRange[], cells: readonly CellChange[]): boolean {
  const wholes = wholesIn(sheet).filter((area) => !isOneCell(area) && ranges.some((range) => contains(range, area)));
  if (!wholes.length || !cells.length) return false;
  const filled = new Set<number>();
  for (const [row, column] of cells) filled.add(keyOf(row, column));
  return wholes.some((area) => {
    // A formula can fill a whole column even when only a few values have been stored.
    if (heightOf(area) * widthOf(area) > filled.size) return cells.some(([row, column]) => isIn(area, row, column));
    const first = filled.has(keyOf(area.top, area.left));
    for (let row = area.top; row <= area.bottom; row++) for (let column = area.left; column <= area.right; column++) {
      if (filled.has(keyOf(row, column)) !== first) return true;
    }
    return false;
  });
}
