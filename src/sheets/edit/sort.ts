// Sorting rows, or columns: by several keys, by value or by color, some in an order of their own.
import { chain, type Op } from '../../core/document/op.ts';
import { formatOf } from '../format.ts';
import { compareText } from '../formula/coerce.ts';
import { copier } from '../formula/rewrite.ts';
import type { Carried, CellRange } from '../grid.ts';
import type { CellFormat, Scalar, Sheet, SortState, Workbook } from '../model.ts';
import { cellName, contains, intersection, parseCell, parseRange, rangeName } from '../refs.ts';
import { colorsIn, colorsOf, hexOf, type CellColors } from './colors.ts';
import { hasMerges } from './merges.ts';
import { regionOf } from './region.ts';
import {
  carrying, wholesIn, cellWith, contentOf, isIn, isOneCell, nothing, putCells, select, selected, usedPart, valuesOf, type CellChange,
  type EditContext, type SheetCommand, type SheetSelection,
} from './selection.ts';
import { tablesOf } from './table-cells.ts';

export interface SortKey {
  readonly at: number;                     // the column of the sheet, or the row if columns are sorted
  readonly descending?: boolean;           // for colors and icons: these last instead of first
  readonly by?: 'value' | 'cellColor' | 'fontColor' | 'icon';
  readonly format?: CellFormat;            // with the fill or the font of the color. Without one: cells that have none
  readonly icon?: { readonly set: string; readonly id?: number };
  readonly list?: readonly string[];       // the order of these, before all others: 'Low', 'Middle', 'High'
}

export interface SortOptions extends EditContext {
  readonly header?: boolean;               // the first row, or column, stays
  readonly byColumn?: boolean;             // sorts columns
  readonly caseSensitive?: boolean;
}

// The first selected range. What is hidden stays where it is. Nothing happens if there are merged cells or array formulas
// for several cells.
export function sortCells(
  workbook: Workbook, selection: SheetSelection, keys: readonly SortKey[], options: SortOptions = {},
): SheetCommand {
  const { index, sheet, ranges } = selected(workbook, selection);
  const { header = false, byColumn = false, caseSensitive = false } = options, area = usedPart(sheet, ranges[0]!);
  if (!area || !keys.length) return nothing(selection);
  const range = !header ? area : byColumn ? { ...area, left: area.left + 1 } : { ...area, top: area.top + 1 }, own = select(index, range);
  if (
    range.top > range.bottom || range.left > range.right || hasArrays(index, sheet, range, options) ||
    hasMerges(workbook, own) || !fitsTables(sheet, range, byColumn)
  ) return nothing(selection);

  const isHidden = (line: number): boolean => (byColumn ? sheet.grid.column(line) : sheet.grid.row(line))?.hidden === true;
  const lines: number[] = [];
  for (let line = byColumn ? range.left : range.top; line <= (byColumn ? range.right : range.bottom); line++) {
    if (!isHidden(line)) lines.push(line);
  }
  const orders = keys.map((key) => orderBy(workbook, index, range, key, options));
  const sorted = lines.toSorted((a, b) => {
    for (const order of orders) {
      const result = order(a, b);
      if (result) return result;
    }
    return a - b;
  });
  const { ops } = chain(workbook, selection,
    () => ({ ops: movedLines(index, sheet, range, lines, sorted, byColumn), selection }),
    (book) => ({ ops: remember(book, index, range, keys, { byColumn, caseSensitive }), selection }));
  return { ops, selection };
}

// Pivot tables, and array formulas that fill several cells, whether they spill or not: these cannot go different ways.
export function hasArrays(index: number, sheet: Sheet, range: CellRange, { calculation }: EditContext): boolean {
  const areas = wholesIn(sheet);
  sheet.grid.eachFormula((row, column, { array, dynamic }) => {
    const area = dynamic && (calculation?.spill(index, row, column) ?? (array === undefined ? undefined : parseRange(array)));
    if (area) areas.push(area);
  });
  return areas.some((area) => !isOneCell(area) && intersection(area, range));
}

// Of a table only the data can be sorted, and only its rows.
export const fitsTables = (sheet: Sheet, range: CellRange, byColumn: boolean): boolean =>
  tablesOf(sheet).every((table) => !intersection(table.range, range) || (!byColumn && contains(table.data, range)));

// Sorts what the active cell is in by its column: what the buttons A to Z and Z to A do.
export function sortByColumn(workbook: Workbook, selection: SheetSelection, descending = false, context: EditContext = {}): SheetCommand {
  const { index, active } = selected(workbook, selection), { range, header } = regionOf(workbook, selection, context);
  const { ops } = sortCells(workbook, select(index, range), [{ at: active.column, descending }], { ...context, header });
  return { ops, selection };
}

// ---- order ----

type Order = (a: number, b: number) => number;

function orderBy(
  workbook: Workbook, index: number, range: CellRange, { at, descending = false, by = 'value', format, icon, list }: SortKey,
  options: SortOptions,
): Order {
  const { byColumn = false, caseSensitive = false } = options, sign = descending ? -1 : 1;
  if (by !== 'value') {
    const colors = colorsIn(workbook, index, range, options), wanted = colorsOf(format ?? {}, hexOf(workbook));
    const matches = ({ fill, font, icon: shown }: CellColors): boolean => {
      if (by === 'cellColor') return fill === wanted.fill;
      if (by === 'fontColor') return font === wanted.font;
      return icon?.id === undefined ? shown === undefined : shown?.set === icon.set && shown.icon === icon.id;
    };
    const places = known((line) => (matches(byColumn ? colors(at, line) : colors(line, at)) ? 0 : 1));
    return (a, b) => sign * (places(a) - places(b));
  }
  const values = valuesOf(workbook, options);
  const value = (line: number): Scalar | undefined => (byColumn ? values.value(index, at, line) : values.value(index, line, at));
  const places = list && new Map(list.map((item, i) => [item.toLowerCase(), i]));
  const placeOf = (one: Scalar): number => (typeof one === 'string' ? places!.get(one.toLowerCase()) ?? list!.length : list!.length);
  return (a, b) => {
    const first = value(a), second = value(b);
    // Blank ones are last in either direction.
    if (first === undefined || second === undefined) return Number(first === undefined) - Number(second === undefined);
    return sign * ((places ? placeOf(first) - placeOf(second) : 0) || compareValues(first, second, caseSensitive));
  };
}

function known(find: (line: number) => number): (line: number) => number {
  const found = new Map<number, number>();
  return (line) => {
    let result = found.get(line);
    if (result === undefined) found.set(line, (result = find(line)));
    return result;
  };
}

// Numbers, then text (small letters first, if they count), then FALSE and TRUE, then errors, which are all the same.
export function compareValues(a: Scalar, b: Scalar, caseSensitive = false): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'string' && typeof b === 'string') return compareText(a, b) || (caseSensitive && a !== b ? (a > b ? -1 : 1) : 0);
  return RANK[typeof a as keyof typeof RANK] - RANK[typeof b as keyof typeof RANK] || (typeof a === 'boolean' ? Number(a) - Number(b) : 0);
}
const RANK = { number: 0, string: 1, boolean: 2, object: 3 } as const;

// ---- moving ----

// Lines that go to where others were. Formulas are as if they were copied there; links and comments go along.
export function movedLines(
  index: number, sheet: Sheet, range: CellRange, lines: readonly number[], sorted: readonly number[], byColumn: boolean,
): Op[] {
  const cells: CellChange[] = [], copiers = new Map<string, ReturnType<typeof copier>>(), to = new Map<number, number>(), { grid } = sheet;
  const [first, last] = byColumn ? [range.top, range.bottom] : [range.left, range.right];
  lines.forEach((line, i) => {
    const from = sorted[i]!;
    if (from === line) return;
    to.set(from, line);
    for (let across = first; across <= last; across++) {
      const [row, column] = byColumn ? [across, line] : [line, across];
      const source = byColumn ? { row: across, column: from } : { row: from, column: across };
      const cell = grid.cell(source.row, source.column);
      let content = contentOf(cell);
      if (cell?.formula !== undefined) {
        let write = copiers.get(cell.formula);
        if (!write) copiers.set(cell.formula, (write = copier(cell.formula)));
        const formula = write(row - source.row, column - source.column);
        content = { ...content, formula, ...(cell.array !== undefined && { array: cellName(row, column) }) };
      }
      cells.push([row, column, cellWith(sheet, row, column, content, formatOf(sheet, source.row, source.column))]);
    }
  });
  const place = (text: string): string | undefined => {
    const cell = parseCell(text);
    const target = cell && isIn(range, cell.row, cell.column) ? to.get(byColumn ? cell.column : cell.row) : undefined;
    return target === undefined ? undefined : byColumn ? cellName(cell!.row, target) : cellName(target, cell!.column);
  };
  const ops = carrying(putCells(index, sheet, cells), carried(range, lines, sorted, byColumn), index);
  for (const [i, { range: at }] of (sheet.links ?? []).entries()) {
    if (place(at)) ops.push({ path: ['sheets', index, 'links', i, 'range'], set: place(at) });
  }
  for (const [i, { cell, box }] of (sheet.comments ?? []).entries()) {
    if (!place(cell)) continue;
    ops.push({ path: ['sheets', index, 'comments', i, 'cell'], set: place(cell) });
    if (box) ops.push({ path: ['sheets', index, 'comments', i, 'box'], set: undefined });
  }
  return ops;
}

// Where each line goes. Those that go nowhere, as they are to be removed, go to where nothing comes.
function carried(range: CellRange, lines: readonly number[], sorted: readonly number[], byColumn: boolean): Carried[] {
  const isFrom = new Set(sorted), isTo = new Set(lines);
  const from = [...sorted, ...lines.filter((line) => !isFrom.has(line))], to = [...lines, ...sorted.filter((line) => !isTo.has(line))];
  return from.map((line, i) => (byColumn
    ? { from: { ...range, left: line, right: line }, to: { row: range.top, column: to[i]! } }
    : { from: { ...range, top: line, bottom: line }, to: { row: to[i]!, column: range.left } }));
}

// How it was sorted is kept with the table, the filter or the sheet, for the dialog and the arrows on the buttons. Of columns it is always
// with the sheet: Excel does not open a file whose filter or table sorts columns.
function remember(
  { sheets }: Workbook, index: number, range: CellRange, keys: readonly SortKey[],
  { byColumn, caseSensitive }: { readonly byColumn: boolean; readonly caseSensitive: boolean },
): Op[] {
  const sheet = sheets[index]!, table = tablesOf(sheet).find((here) => contains(here.range, range));
  const filter = parseRange(sheet.filter?.range ?? '');
  const state: SortState = {
    range: rangeName(range), ...(byColumn && { byColumn }), ...(caseSensitive && { caseSensitive }),
    keys: keys.map(({ at, list, ...key }) => ({
      range: rangeName(byColumn ? { ...range, top: at, bottom: at } : { ...range, left: at, right: at }), ...key,
      ...(list && { custom: list.join(',') }),
    })),
  };
  return [{
    path: ['sheets', index, ...(byColumn ? [] : table ? ['tables', table.item] : filter && contains(filter, range) ? ['filter'] : []), 'sort'],
    set: state,
  }];
}
