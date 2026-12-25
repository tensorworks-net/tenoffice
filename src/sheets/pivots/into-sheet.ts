// Where pivot tables go in a sheet: what is in their way, the cells that change, how these look, and which are merged.
import type { Op } from '../../core/document/op.ts';
import { equal } from '../../core/equal.ts';
import { cellWith, contentOf, isIn, putCells } from '../edit/selection.ts';
import { internFormat, mergeFormat } from '../format.ts';
import { type CellRange, MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { Cell, CellFormat, PivotCacheField, PivotLine, PivotTable, Sheet, Workbook } from '../model.ts';
import { intersection, parseRange, rangeName } from '../refs.ts';
import type { PivotCell } from './cells.ts';
import { mergedLabels } from './merges.ts';
import { itemKey } from './values.ts';

// Why a pivot table cannot be worked out: its data is not in the workbook, there is something where it would go, it does
// not fit into the sheet, or nothing would be left of it.
export type PivotProblem = 'source' | 'occupied' | 'size' | 'empty';

// A table that has been worked out anew.
export interface NewPlace {
  readonly sheet: number;
  readonly item: number;                   // in the list of its sheet
  readonly old: PivotTable;
  readonly pivot: PivotTable;
  readonly cells: readonly PivotCell[];
  readonly range: CellRange;               // where it was
  readonly place: CellRange;               // where it is now
}

// The cells of a table, and those of the filters above it.
export function areasOf({ range, body }: Pick<PivotTable, 'range' | 'body'>): CellRange[] {
  const area = parseRange(range), { pages } = body ?? {};
  if (!area) return [];
  if (!pages || area.top <= pages.rows) return [area];
  return [
    area,
    { top: area.top - pages.rows - 1, bottom: area.top - 2, left: area.left, right: area.left + pages.columns * 3 - 2 },
  ];
}

// What keeps tables from being put where they would go: together, for one may make room for another.
export function problemOf({ sheets }: Workbook, made: readonly NewPlace[]): PivotProblem | undefined {
  const taken: { readonly sheet: number; readonly area: CellRange }[] = [];
  for (const { sheet: index, pivot } of made) {
    const { grid, tables = [], pivots = [], merges = [] } = sheets[index]!, here = made.filter(({ sheet }) => sheet === index);
    const old = here.flatMap((one) => areasOf(one.old)),
      others = pivots.filter((_, item) => !here.some((one) => one.item === item));
    const fixed = [...tables.map(({ range }) => range), ...merges].flatMap((range) => parseRange(range) ?? []);
    const inTheWay = [
      ...fixed.filter((range) => !old.some((area) => intersection(area, range))), ...others.flatMap(areasOf),
      ...taken.flatMap(({ sheet, area }) => (sheet === index ? [area] : [])),
    ];
    for (const area of areasOf(pivot)) {
      if (area.bottom >= MAX_ROWS || area.right >= MAX_COLUMNS) return 'size';
      if (inTheWay.some((other) => intersection(area, other))) return 'occupied';
      for (const [row, column, { value, formula }] of grid.cells(area)) {
        if ((value !== undefined || formula !== undefined) && !old.some((one) => isIn(one, row, column))) return 'occupied';
      }
      taken.push({ sheet: index, area });
    }
  }
  return undefined;
}

// Puts the tables of one sheet into it. `before` and `after` are the fields of their cache.
export function opsInto(
  sheet: Sheet, index: number, made: readonly NewPlace[], before: readonly PivotCacheField[], after: readonly PivotCacheField[],
): Op[] {
  const cells = made.flatMap((one) => cellsOf(sheet, one)),
    old = made.flatMap((one) => areasOf(one.old)),
    { merges = [] } = sheet;
  const wanted = made.flatMap(({ pivot, place }) => mergedLabels(pivot, after).map((range) => rangeName(at(range, place))));
  const were = new Set(
    made.flatMap(({ old: pivot, range }) => mergedLabels(pivot, before).map((one) => rangeName(at(one, range)))),
  );
  const isGone = (name: string): boolean => {
    const range = parseRange(name);
    return were.has(name) || (range !== undefined && old.some((area) => intersection(area, range)));
  };
  const now = [
    ...merges.filter((name) => wanted.includes(name) || !isGone(name)),
    ...wanted.filter((name) => !merges.includes(name)),
  ];
  return [
    ...putCells(index, sheet, cells),
    ...(equal(now, merges) ? [] : [{ path: ['sheets', index, 'merges'], set: now.length ? now : undefined }]),
  ];
}
const at = ({ top, left, bottom, right }: CellRange, place: CellRange): CellRange =>
  ({ top: place.top + top, left: place.left + left, bottom: place.top + bottom, right: place.left + right });

// ---- cells ----

type Change = readonly [row: number, column: number, cell: Cell | null];

function cellsOf(sheet: Sheet, { old, pivot, cells, range, place }: NewPlace): Change[] {
  const changes = new Map<string, Change>(), formatOf = formatsOf(sheet, old, pivot, range);
  const put = (row: number, column: number, cell: Cell | null): void => { changes.set(`${row},${column}`, [row, column, cell]); };
  // All that was there goes, but for what comes back.
  for (const area of [...areasOf(old), ...areasOf(pivot)])
    for (const [row, column] of sheet.grid.cells(area)) put(row, column, cellWith(sheet, row, column, {}, undefined));
  const known = new Set(cells.map(({ row, column }) => `${row},${column}`)), gaps: PivotCell[] = [];
  for (let row = 0; row <= place.bottom - place.top; row++) {
    for (let column = 0; column <= place.right - place.left; column++)
      if (!known.has(`${row},${column}`)) gaps.push({ row, column, value: undefined });
  }
  for (const cell of [...cells, ...gaps]) {
    const row = place.top + cell.row,
      column = place.left + cell.column,
      before = sheet.grid.cell(row, column),
      format = formatOf(cell);
    const value = isNearly(cell.value, before?.value) ? before!.value : cell.value;
    const own: Cell = { ...(value !== undefined && value !== '' && { value }), ...(format && { format: internFormat(format) }) };
    if (equal(before ?? {}, own)) changes.delete(`${row},${column}`);
    else put(row, column, cellWith(sheet, row, column, contentOf(own), own.format));
  }
  return [...changes.values()];
}

// Sums that are not added up in the same order differ in their last digits. That is no change.
const isNearly = (value: unknown, before: unknown): boolean =>
  typeof value === 'number' &&
  typeof before === 'number' &&
  value !== before &&
  Math.abs(value - before) <= 1e-12 * Math.abs(before);

const CENTERED = { horizontal: 'center', vertical: 'center', wrap: true } as const;

// Cells keep the look they had: the number of the same items, or else one of a line of the same kind. Number formats and
// indents are those of the fields.
function formatsOf(
  { grid }: Sheet,
  before: PivotTable, now: PivotTable, range: CellRange,
): (cell: PivotCell) => CellFormat | undefined {
  const { body: old } = before,
    body = now.body!,
    rows = old && matching(old.rows, body.rows, before, now),
    columns = old && matching(old.columns, body.columns, before, now);
  const lookedLike = ({ row, column }: PivotCell): CellFormat | undefined => {
    if (!old || !rows || !columns) return undefined;
    const from = row >= body.top ? rows(row - body.top) : row < old.top ? row - old.top : undefined;
    const across = column >= body.left ? columns(column - body.left) : column < old.left ? column - old.left : undefined;
    return from === undefined || across === undefined
      ? undefined
      : grid.cell(range.top + old.top + from, range.left + old.left + across)?.format;
  };
  return (cell) => {
    const { number, indent, isButton, isCentered } = cell,
      { pivotButton: _, align: known, ...kept } = lookedLike(cell) ?? {},
      { indent: _indent, ...align } = known ?? {};
    const own: CellFormat = {
      ...(number !== undefined && { number }),
      ...(isButton && { pivotButton: true }),
      ...(indent !== undefined && !isCentered && { align: { horizontal: 'left', ...(indent > 0 && { indent }) } }),
    };
    const usual = { ...(isCentered && CENTERED), ...align },
      format = mergeFormat({ ...kept, ...(Object.keys(usual).length && { align: usual }) }, own);
    return Object.keys(format).length ? format : undefined;
  };
}

// For each line the place of the one it was, or of one of its kind.
function matching(
  old: readonly PivotLine[], now: readonly PivotLine[], before: PivotTable, after: PivotTable,
): (line: number) => number | undefined {
  const measure = ({ dataFields = [] }: PivotTable, data = -1): string => {
    const { field, function: summary = 'sum', showAs } = dataFields[data] ?? {};
    return `${field},${summary},${showAs?.as}`;
  };
  const kind = (pivot: PivotTable, { items = [], kind: own, data }: PivotLine): string =>
    `${own}/${items.length}/${measure(pivot, data)}`;
  const same = (pivot: PivotTable, line: PivotLine): string =>
    [kind(pivot, line), line.function, pivot.dataFields?.[line.data ?? -1]?.name, ...(line.items ?? []).map(itemKey)].join('\0');
  const places = new Map<string, number>(),
    kinds = new Map<string, number>();
  old.forEach((line, i) => {
    places.set(same(before, line), i);
    if (!kinds.has(kind(before, line))) kinds.set(kind(before, line), i);
  });
  return (i) => {
    const line = now[i];
    return line && (places.get(same(after, line)) ?? kinds.get(kind(after, line)));
  };
}
