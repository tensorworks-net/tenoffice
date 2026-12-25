// Filling cells with what stands beside them: copies, or a series that goes on.
import { applyAll, chain, type Op } from '../../core/document/op.ts';
import { formatOf, resolveFormat } from '../format.ts';
import { round15 } from '../formula/coerce.ts';
import { copier } from '../formula/rewrite.ts';
import { MAX_COLUMNS, MAX_ROWS, type CellRange, type GridEdit } from '../grid.ts';
import { plainValue } from '../layout/environment.ts';
import type { Workbook } from '../model.ts';
import { contains } from '../refs.ts';
import { copy, isFiltered } from './clip.ts';
import { attach, FILL, paste } from './paste.ts';
import {
  cellWith, contentOf, cutsWhole, filledPart, heightOf, isCovered, nothing, putCells, select, selected, usedPart, valuesOf,
  widthOf, type CellChange, type EditContext, type Place, type SheetCommand, type SheetSelection,
} from './selection.ts';
import { continued, later, type DateUnit, type SeriesCell, type SeriesOptions } from './series.ts';
import { withTables } from './table-cells.ts';

export type Side = 'down' | 'right' | 'up' | 'left';

// Copies the first row of each range into the others (Ctrl+D), or the last one upwards, or columns. A range that is only
// one row high gets the row before it.
export function fill(workbook: Workbook, selection: SheetSelection, side: Side = 'down'): SheetCommand {
  const { index, sheet, ranges } = selected(workbook, selection);
  const steps = ranges.flatMap((range) => {
    const { top, left, bottom, right } = range, isDown = side === 'down' || side === 'up';
    const isForward = side === 'down' || side === 'right', isThin = isDown ? top === bottom : left === right;
    const [first, last] = isDown ? [top, bottom] : [left, right];
    const from = isForward ? (isThin ? first - 1 : first) : isThin ? last + 1 : last;
    if (from < 0 || from >= (isDown ? MAX_ROWS : MAX_COLUMNS)) return [];
    const [start, end] = isThin ? [first, last] : isForward ? [first + 1, last] : [first, last - 1];
    const source = select(index, isDown ? { ...range, top: from, bottom: from } : { ...range, left: from, right: from });
    const target = filledPart(sheet, isDown ? { ...range, top: start, bottom: end } : { ...range, left: start, right: end });
    if (!target) return [];
    return [(book: Workbook) => ({ ops: paste(book, select(index, target), copy(book, source)!, { what: 'fill' }).ops, selection })];
  });
  return chain(workbook, selection, ...steps);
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
  if (options.only !== 'formats' && cutsWhole(sheet, [area])) return nothing(selection);

  const size = isDown ? heightOf(source) : widthOf(source), start = isDown ? source.top : source.left;
  const cells: CellChange[] = [], skips = isFiltered(sheet), copiers = new Map<string, ReturnType<typeof copier>>();
  const [first, last] = isDown ? [area.top, area.bottom] : [area.left, area.right];
  const whole = (isDown ? widthOf(source) : heightOf(source)) === (isDown ? MAX_COLUMNS : MAX_ROWS);
  // Of whole columns and rows, as far as there is anything.
  const part = whole ? usedPart(sheet, source) : source;
  const lines = !part ? [0, -1] as const : isDown ? [part.left, part.right] as const : [part.top, part.bottom] as const;
  const infos: Op[] = !whole || options.only === 'contents' ? [] : Array.from({ length: last - first + 1 }, (_, i) => {
    const origin = start + ((((first + i - start) % size) + size) % size);
    const format = (isDown ? sheet.grid.row(origin) : sheet.grid.column(origin))?.format ?? null;
    return {
      path: ['sheets', index, 'grid'],
      edit: (isDown ? { rows: { format }, at: first + i, count: 1 } : { columns: { format }, at: first + i, count: 1 }) satisfies GridEdit,
    };
  });
  const target = applyAll(workbook, infos).sheets[index]!;
  const place = (line: number, along: number): Place => (isDown ? { row: along, column: line } : { row: line, column: along });
  for (let line = lines[0]; line <= lines[1]; line++) {
    const from = Array.from({ length: size }, (_, i): SeriesCell => {
      const { row, column } = place(line, start + i), cell = sheet.grid.cell(row, column);
      const value = cell?.formula === undefined ? plainValue(cell?.value) : undefined;
      const { number } = resolveFormat(workbook, formatOf(sheet, row, column));
      return { ...(value !== undefined && { value }), ...(number !== undefined && { number }) };
    });
    const at = continued(from, { ...options, date1904 });
    let skipped = 0;
    for (let along = isForward ? first : last; along >= first && along <= last; along += isForward ? 1 : -1) {
      const { row, column } = place(line, along);
      if (isDown && skips(row)) {
        skipped += isForward ? 1 : -1;
        continue;
      }
      const offset = along - start - skipped, origin = place(line, start + (((offset % size) + size) % size));
      const cell = sheet.grid.cell(origin.row, origin.column);
      const { array: _, dynamic, formula, ...content } = contentOf(cell);
      const value = formula === undefined ? at(offset) : undefined, had = sheet.grid.cell(row, column);
      let write = formula === undefined ? undefined : copiers.get(formula);
      if (formula !== undefined && !write) copiers.set(formula, (write = copier(formula)));
      const says = write ? { formula: write(row - origin.row, column - origin.column), ...(dynamic && { dynamic }) }
        : value === undefined ? content
        : { value };
      const looks = options.only === 'contents' ? { row, column } : origin;
      const now = options.only === 'formats' ? contentOf(had) : says;
      cells.push([row, column, cellWith(target, row, column, now, formatOf(sheet, looks.row, looks.column))]);
    }
  }
  // Conditions, validations and merges are repeated as the cells are.
  const places: Place[] = [], clip = copy(workbook, select(index, source))!;
  for (let along = isForward ? first : start - size; isForward ? along <= last : along > first - size; along += isForward ? size : -size) {
    places.push(isDown ? { row: along, column: source.left } : { row: source.top, column: along });
  }
  const { ops } = chain(workbook, selection,
    () => ({ ops: [...infos, ...putCells(index, target, cells)], selection }),
    (book) => ({ ops: options.only === 'contents' ? [] : attach(book, index, clip, places, [area], FILL), selection }));
  return { ...withTables(workbook, index, { ops, selection }), selection: { ...now, active: selection.active } };
}

function fillBack(workbook: Workbook, selection: SheetSelection, source: CellRange, to: CellRange): SheetCommand {
  const { index, sheet } = selected(workbook, selection);
  const gone = to.bottom < source.bottom ? { ...source, top: to.bottom + 1 } : { ...source, left: to.right + 1 };
  if ((to.bottom === source.bottom && to.right === source.right) || cutsWhole(sheet, [gone])) return nothing(selection);
  const cells = Array.from(
    sheet.grid.cells(gone),
    ([row, column, { format }]): CellChange => [row, column, cellWith(sheet, row, column, {}, format)],
  );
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
  if (cutsWhole(sheet, ranges)) return nothing(selection);
  for (const whole of ranges) {
    const { bottom, right } = (stop === undefined ? filledPart(sheet, whole) : whole) ?? whole, range = { ...whole, bottom, right };
    const isRow = byRow ?? widthOf(whole) > heightOf(whole), count = isRow ? widthOf(range) : heightOf(range);
    const lines = isRow ? heightOf(range) : widthOf(range);
    for (let line = 0; line < lines; line++) {
      const place = (i: number): Place =>
        (isRow ? { row: range.top + line, column: range.left + i } : { row: range.top + i, column: range.left + line });
      const start = place(0), first = sheet.grid.cell(start.row, start.column)?.value, format = formatOf(sheet, start.row, start.column);
      if (typeof first !== 'number') continue;
      for (let i = 1; i < count; i++) {
        const value = type === 'linear' ? round15(first + i * step)
          : type === 'growth' ? round15(first * step ** i)
          : later(first, i * step, type, date1904);
        const isDownward = type === 'growth' ? Math.abs(step) < 1 : step < 0;
        if (stop !== undefined && (isDownward ? value < stop : value > stop)) break;
        const { row, column } = place(i);
        if (!isCovered(sheet, row, column)) cells.push([row, column, cellWith(sheet, row, column, { value }, format)]);
      }
    }
  }
  return withTables(workbook, index, { ops: putCells(index, sheet, cells), selection });
}
