// Filters: which rows of a list are shown. A sheet has one of its own, and each table can have one.
import { chain, type Op, type Path } from '../../core/document/op.ts';
import { formatOf, resolveFormat } from '../format.ts';
import { fromSerial, toSerial } from '../formula/dates.ts';
import type { CellRange, GridEdit } from '../grid.ts';
import type { AutoFilter, CellFormat, FilterColumn, Scalar, Sheet, Workbook } from '../model.ts';
import { isDateCode } from '../number/code.ts';
import { formatValue } from '../number/format.ts';
import { contains, intersection, parseRange, rangeName } from '../refs.ts';
import { colorsIn, hexOf, type CellColors } from './colors.ts';
import { dynamicLimits, isBlank, limitOf, testOf, type FilterCell, type FilterTest, type Judged } from './filter-tests.ts';
import { regionOf } from './region.ts';
import {
  cellRange, nothing, selected, usedPart, valuesOf, type EditContext, type SheetCommand, type SheetSelection,
} from './selection.ts';
import { compareValues } from './sort.ts';
import { tableAt, tablesOf } from './table-cells.ts';

export interface FilterHere {
  readonly path: Path;
  readonly filter: AutoFilter;
  readonly range: CellRange;               // with the header
}

// The filter that the active cell is in, or else that of the sheet.
export function filterAt(workbook: Workbook, selection: SheetSelection): FilterHere | undefined {
  const { index, sheet, active } = selected(workbook, selection), table = tableAt(sheet, active);
  const filter = table ? table.table.filter : sheet.filter, range = filter && parseRange(filter.range);
  return filter && range && {
    path: table ? ['sheets', index, 'tables', table.item, 'filter'] : ['sheets', index, 'filter'], filter, range,
  };
}

// Puts buttons on the list the selection is in, or takes them away and shows all of it.
export function toggleFilter(workbook: Workbook, selection: SheetSelection, context: EditContext = {}): SheetCommand {
  const { index, sheet, active } = selected(workbook, selection), here = filterAt(workbook, selection), table = tableAt(sheet, active);
  if (here) return { ops: [{ path: here.path, set: undefined }, ...showRows(index, sheet, here.range)], selection };
  if (table) {
    if (table.table.header === false) return nothing(selection);
    return {
      ops: [{
        path: ['sheets', index, 'tables', table.item, 'filter'],
        set: { range: rangeName({ ...table.range, bottom: table.data.bottom }) } satisfies AutoFilter,
      }],
      selection,
    };
  }
  const { range } = regionOf(workbook, selection, context), { grid } = sheet;
  if (
    !grid.used || tablesOf(sheet).some((other) => intersection(other.range, range)) ||
    (range.top === range.bottom && !valuesOf(workbook, context).value(index, range.top, range.left))
  ) return nothing(selection);
  return { ops: [{ path: ['sheets', index, 'filter'], set: { range: rangeName(range) } satisfies AutoFilter }], selection };
}

// Shows the rows in which a column of the sheet meets the criteria, as well as those of the other columns. Without any it
// takes them away from the column.
export function filterColumn(
  workbook: Workbook, selection: SheetSelection, column: number, criteria: FilterColumn | undefined,
  context: EditContext = {},
): SheetCommand {
  const here = filterAt(workbook, selection);
  if (!here || column < here.range.left || column > here.range.right) return nothing(selection);
  const { [column - here.range.left]: old, ...others } = here.filter.columns ?? {}, isSame = old?.hiddenButton === undefined;
  const now = criteria
    ? { ...others, [column - here.range.left]: isSame ? criteria : { ...criteria, hiddenButton: old.hiddenButton } }
    : others;
  return applyFilter(workbook, selection, here, now, context);
}

// Shows all rows, but leaves the buttons.
export function clearFilter(workbook: Workbook, selection: SheetSelection, context: EditContext = {}): SheetCommand {
  const here = filterAt(workbook, selection);
  return here ? applyFilter(workbook, selection, here, {}, context) : nothing(selection);
}

// Judges all rows again, as values may have changed. Rows that were added below belong to the list now.
export function reapplyFilter(workbook: Workbook, selection: SheetSelection, context: EditContext = {}): SheetCommand {
  const here = filterAt(workbook, selection);
  return here ? applyFilter(workbook, selection, here, here.filter.columns ?? {}, context) : nothing(selection);
}

function applyFilter(
  workbook: Workbook, selection: SheetSelection, here: FilterHere, columns: Readonly<Record<number, FilterColumn>>,
  context: EditContext,
): SheetCommand {
  const { index, sheet } = selected(workbook, selection);
  const range = here.path.includes('tables') ? here.range : withRowsBelow(workbook, index, here.range, context);
  const judged = judgedIn(workbook, index, range, context);
  const known = Object.fromEntries(Object.entries(columns).map(([offset, column]) => {
    const own = judged(range.left + Number(offset));
    if (column.type === 'top') {
      const limit = limitOf(column, own.numbers());
      return [offset, { ...column, ...(limit !== undefined && { limit }) }];
    }
    return [offset, column.type === 'dynamic' ? { ...column, ...dynamicLimits(column.kind, own) } : column];
  }));
  const { columns: _, ...rest } = here.filter;
  const filter: AutoFilter = { ...rest, range: rangeName(range), ...(Object.keys(known).length && { columns: known }) };
  return chain(workbook, selection,
    () => ({ ops: [{ path: here.path, set: filter }], selection }),
    (book) => ({ ops: showRows(index, sheet, range, rowTest(book, index, range, filter, context)), selection }));
}

function withRowsBelow(workbook: Workbook, index: number, range: CellRange, context: EditContext): CellRange {
  const values = valuesOf(workbook, context), sheet = workbook.sheets[index]!, { used } = sheet.grid, tables = tablesOf(sheet);
  const hasRow = (row: number): boolean => {
    if (tables.some((table) => intersection(table.range, { ...range, top: row, bottom: row }))) return false;
    for (let column = range.left; column <= range.right; column++) if (!isBlank(values.value(index, row, column))) return true;
    return false;
  };
  let { bottom } = range;
  while (used && bottom < used.bottom && hasRow(bottom + 1)) bottom++;
  return { ...range, bottom };
}

// ---- judging ----

const dayOf = (now: Date, date1904: boolean): number => toSerial(now.getFullYear(), now.getMonth() + 1, now.getDate(), date1904);

function judgedIn(
  workbook: Workbook, index: number, range: CellRange, { now = new Date(), ...context }: EditContext,
): (column: number) => Judged {
  const { date1904 = false } = workbook.calculation, values = valuesOf(workbook, context);
  const part = usedPart(workbook.sheets[index]!, range), hex = hexOf(workbook);
  return (column) => ({
    today: dayOf(now, date1904), date1904, hex,
    numbers: () => {
      const numbers: number[] = [];
      for (let row = range.top + 1; row <= Math.min(range.bottom, part?.bottom ?? -1); row++) {
        const value = values.value(index, row, column);
        if (typeof value === 'number') numbers.push(value);
      }
      return numbers;
    },
  });
}

function cellsIn(workbook: Workbook, index: number, range: CellRange, context: EditContext): (row: number, column: number) => FilterCell {
  const sheet = workbook.sheets[index]!, values = valuesOf(workbook, context);
  const colors = colorsIn(workbook, index, range, context), { date1904 = false } = workbook.calculation;
  const { locale = 'en-US' } = context;
  return (row, column) => {
    const value = values.value(index, row, column);
    const code = (): string | undefined => resolveFormat(workbook, formatOf(sheet, row, column)).number;
    return {
      value, text: () => formatValue(value, code(), { locale, date1904 }).text, isDate: () => isDateCode(code()),
      colors: () => colors(row, column),
    };
  };
}

// Whether a row is shown. `except` leaves a column out.
function rowTest(
  workbook: Workbook, index: number, range: CellRange, { columns = {} }: AutoFilter, context: EditContext, except?: number,
): (row: number) => boolean {
  const judged = judgedIn(workbook, index, range, context), cells = cellsIn(workbook, index, range, context);
  const tests: (readonly [number, FilterTest])[] = [];
  for (const [offset, criteria] of Object.entries(columns)) {
    const column = range.left + Number(offset);
    if (column !== except) tests.push([column, testOf(criteria, judged(column))]);
  }
  return (row) => tests.every(([column, test]) => test(cells(row, column)));
}

export function showRows(
  index: number, { grid }: Pick<Sheet, 'grid'>, { top, bottom }: CellRange, isShown: (row: number) => boolean = () => true,
): Op[] {
  const { at, count } = grid.rowInfos.at(-1) ?? { at: 0, count: 1 };
  const ops: Op[] = [], last = Math.min(bottom, Math.max(grid.used?.bottom ?? 0, at + count - 1));
  let start = top + 1, change: boolean | undefined; // what the rows from `start` on are to be
  const end = (row: number): void => {
    if (change === undefined) return;
    const edit: GridEdit = { rows: { hidden: change || null }, at: start, count: row - start };
    ops.push({ path: ['sheets', index, 'grid'], edit });
  };
  for (let row = top + 1; row <= last; row++) {
    const hidden = !isShown(row), next = hidden === (grid.row(row)?.hidden === true) ? undefined : hidden;
    if (next === change) continue;
    end(row);
    [start, change] = [row, next];
  }
  end(last + 1);
  return ops;
}

// ---- the menu ----

interface Choice {
  readonly count: number;                  // of cells
  readonly chosen: boolean;                // the filter lets them through
}
export interface FilterChoices {
  readonly kind: 'number' | 'date' | 'text';  // what most cells have, which decides what criteria are offered
  readonly texts: readonly (Choice & { readonly text: string; readonly value: Scalar })[]; // in order. Without dates
  readonly dates: readonly (Choice & { readonly year: number; readonly month: number; readonly day: number })[];
  readonly blanks: Choice;
  readonly fills: readonly (string | undefined)[];  // 'RRGGBB'; undefined: none
  readonly fonts: readonly (string | undefined)[];
  readonly icons: readonly NonNullable<CellColors['icon']>[];
}

// What a column has, in the rows that the other columns let through.
export function filterChoices(
  workbook: Workbook, selection: SheetSelection, column: number, context: EditContext = {},
): FilterChoices | undefined {
  const { index, sheet } = selected(workbook, selection), here = filterAt(workbook, selection);
  if (!here || column < here.range.left || column > here.range.right) return undefined;
  const { range, filter } = here, { date1904 = false } = workbook.calculation;
  const isShown = rowTest(workbook, index, range, filter, context, column), cells = cellsIn(workbook, index, range, context);
  const own = filter.columns?.[column - range.left];
  const chosen = own ? testOf(own, judgedIn(workbook, index, range, context)(column)) : () => true;
  const texts = new Map<string, { text: string; value: Scalar; count: number; chosen: boolean }>();
  const dates = new Map<number, { count: number; chosen: boolean }>(), counts = { number: 0, date: 0, text: 0 };
  const fills = new Set<string | undefined>(), fonts = new Set<string | undefined>();
  const icons = new Map<string, NonNullable<CellColors['icon']>>();
  let blanks = 0, hasBlanks = false;
  for (let row = range.top + 1; row <= Math.min(range.bottom, sheet.grid.used?.bottom ?? -1); row++) {
    if (!isShown(row)) continue;
    const cell = cells(row, column), { value } = cell, { fill, font, icon } = cell.colors(), isChosen = chosen(cell);
    fills.add(fill);
    fonts.add(font);
    if (icon) icons.set(`${icon.set}${icon.icon}`, icon);
    if (value === undefined || isBlank(value)) {
      blanks++;
      hasBlanks ||= isChosen;
    } else if (typeof value === 'number' && cell.isDate() && value >= 1) {
      const day = Math.floor(value), old = dates.get(day);
      counts.date++;
      dates.set(day, { count: (old?.count ?? 0) + 1, chosen: old?.chosen === true || isChosen });
    } else {
      const text = cell.text(), key = text.toLowerCase(), old = texts.get(key);
      counts[typeof value === 'number' ? 'number' : 'text']++;
      texts.set(key, { text, value, ...old, count: (old?.count ?? 0) + 1, chosen: old?.chosen === true || isChosen });
    }
  }
  const { number, date, text } = counts;
  return {
    kind: date > 0 && date >= number && date >= text ? 'date' : number > text ? 'number' : 'text',
    texts: [...texts.values()].sort((a, b) => compareValues(a.value, b.value)),
    dates: [...dates].sort(([a], [b]) => b - a).map(([day, found]) => ({ ...fromSerial(day, date1904), ...found })),
    blanks: { count: blanks, chosen: blanks > 0 && hasBlanks }, fills: [...fills], fonts: [...fonts], icons: [...icons.values()],
  };
}

// The criteria that a cell itself gives: 'filter by the value, or the color, of this cell'.
export function filterByCell(
  workbook: Workbook, selection: SheetSelection, by: 'value' | 'cellColor' | 'fontColor' = 'value', context: EditContext = {},
): SheetCommand {
  const { index, sheet, active: { row, column } } = selected(workbook, selection);
  const cell = cellsIn(workbook, index, cellRange({ row, column }), context)(row, column);
  const { fill, font } = resolveFormat(workbook, formatOf(sheet, row, column));
  const format: CellFormat = by === 'cellColor' ? { ...(fill && { fill }) } : { ...(font?.color && { font: { color: font.color } }) };
  const criteria: FilterColumn = by !== 'value' ? { type: 'color', format, ...(by === 'fontColor' && { cellColor: false }) }
    : isBlank(cell.value) ? { type: 'values', values: [], blanks: true }
    : { type: 'values', values: [cell.text()] };
  return chain(workbook, selection, (book) => {
    const here = filterAt(book, selection);
    return here && contains(here.range, cellRange({ row, column })) ? nothing(selection) : toggleFilter(book, selection, context);
  }, (book) => filterColumn(book, selection, column, criteria, context));
}
