// Taking text apart into columns, and rows that are there twice out of a list.
import { chain } from '../../core/document/op.ts';
import { formatOf, internFormat, mergeFormat } from '../format.ts';
import { toSerial } from '../formula/dates.ts';
import { MAX_COLUMNS, MAX_ROWS, type CellRange } from '../grid.ts';
import { plainValue } from '../layout/environment.ts';
import type { Cell, Workbook } from '../model.ts';
import { contains, intersection, parseRange } from '../refs.ts';
import { unmerge } from './attached.ts';
import { cellFrom } from './enter.ts';
import { hasMerges } from './merges.ts';
import { regionOf } from './region.ts';
import {
  cellWith, cutsWhole, nothing, putCells, select, selected, usedPart, valuesOf, type CellChange, type EditContext,
  type Place, type SheetCommand, type SheetSelection,
} from './selection.ts';
import { fitsTables, hasArrays, movedLines } from './sort.ts';
import { setTableRange, tablesOf, withTables } from './table-cells.ts';

export type FieldKind = 'general' | 'text' | 'skip' | 'DMY' | 'MDY' | 'YMD' | 'YDM' | 'DYM' | 'MYD'; // the last six: dates in this order

export interface SplitOptions extends Pick<EditContext, 'locale'> {
  readonly delimiters?: readonly string[]; // ',', ';', '\t', ' '…
  readonly widths?: readonly number[];     // instead of them: where each field but the first begins
  readonly together?: boolean;             // several delimiters in a row are one
  readonly quote?: '"' | "'" | null;       // default '"': what stands between these is one field
  readonly kinds?: readonly FieldKind[];   // of the fields, in order. Default 'general': as if it was typed
  readonly to?: Place;                     // where the first field of the first cell goes. Default: over the cell itself
}

// The fields of a text, which the dialog shows as well.
export function splitText(text: string, { delimiters = ['\t'], widths, together = false, quote = '"' }: SplitOptions): string[] {
  if (widths) return [0, ...widths].map((from, i) => text.slice(from, widths[i]).trim());
  const fields: string[] = [];
  let field = '', isQuoted = false, wasDelimiter = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (isQuoted) {
      if (char !== quote) field += char;
      else if (text[i + 1] === quote) field += text[++i]!;
      else isQuoted = false;
    } else if (char === quote && field === '') isQuoted = true;
    else if (delimiters.includes(char)) {
      if (!(together && wasDelimiter)) fields.push(field);
      field = '';
      wasDelimiter = true;
      continue;
    } else field += char;
    wasDelimiter = false;
  }
  return [...fields, field];
}

// Splits the texts of the first selected column over it and those beside it. Formulas, numbers and blank cells stay.
export function textToColumns(workbook: Workbook, selection: SheetSelection, options: SplitOptions): SheetCommand {
  const { index, sheet, ranges: [range] } = selected(workbook, selection);
  const { kinds = [], locale, to = { row: range!.top, column: range!.left } } = options;
  const part = usedPart(sheet, { ...range!, right: range!.left });
  if (!part) return nothing(selection);
  const cells: CellChange[] = [];
  let widest = 1;
  for (const [row, , { value, formula }] of sheet.grid.cells(part)) {
    const text = plainValue(value);
    if (formula !== undefined || typeof text !== 'string') continue;
    let column = to.column;
    splitText(text, options).forEach((field, i) => {
      const kind = kinds[i] ?? 'general';
      if (kind === 'skip') return;
      const at = row - range!.top + to.row;
      cells.push([at, column, fieldCell(workbook, index, at, column, field, kind, locale)]);
      column++;
    });
    widest = Math.max(widest, column - to.column);
  }
  const area: CellRange = { top: to.row, left: to.column, bottom: to.row + part.bottom - range!.top, right: to.column + widest - 1 };
  if (!cells.length || area.bottom >= MAX_ROWS || area.right >= MAX_COLUMNS || cutsWhole(sheet, [area])) return nothing(selection);
  // Excel refuses a partial merge but writes hidden fields into a complete one. Expose all the fields here.
  for (const merge of sheet.merges ?? []) {
    const whole = parseRange(merge);
    if (whole && intersection(area, whole) && !contains(area, whole)) return nothing(selection);
  }
  const ops = [...unmerge(index, sheet, [area]), ...putCells(index, sheet, cells)];
  return withTables(workbook, index, { ops, selection: select(index, area) });
}

function fieldCell(
  workbook: Workbook, index: number, row: number, column: number, field: string, kind: Exclude<FieldKind, 'skip'>,
  locale = 'en-US',
): Cell | null {
  const sheet = workbook.sheets[index]!, own = formatOf(sheet, row, column);
  if (field === '' || kind === 'general') return cellFrom(workbook, sheet, row, column, field, locale);
  if (kind === 'text') return cellWith(sheet, row, column, { value: field }, internFormat(mergeFormat(own ?? {}, { number: '@' })));
  const date = readDate(field, kind, workbook.calculation.date1904);
  return date === undefined
    ? cellWith(sheet, row, column, { value: field }, own)
    : cellWith(sheet, row, column, { value: date }, internFormat(mergeFormat(own ?? {}, { number: 'm/d/yyyy' })));
}

// '3.4.24', '20240403', '3 Apr 2024' are not all in the order of the country.
function readDate(text: string, order: string, date1904?: boolean): number | undefined {
  const digits = /^\s*(\d+)\s*$/.exec(text)?.[1], parts = digits ? inParts(digits, order) : text.split(/[^\p{L}\d]+/u).filter(Boolean);
  if (parts.length < 3) return undefined;
  const [year, month, day] = [...'YMD'].map((unit) => parts[order.indexOf(unit)]!);
  const number = /^\d+$/.test(month!) ? Number(month) : MONTHS.indexOf(month!.slice(0, 3).toLowerCase()) + 1;
  const full = Number(year) < 100 && year!.length < 3 ? Number(year) + (Number(year) < 30 ? 2000 : 1900) : Number(year);
  const isDate = full >= 1900 && full < 10_000 && number >= 1 && number <= 12 && Number(day) >= 1 &&
    Number(day) <= new Date(Date.UTC(full, number, 0)).getUTCDate();
  return isDate ? toSerial(full, number, Number(day), date1904) : undefined;
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const inParts = (digits: string, order: string): string[] => {
  if (digits.length !== 8 && digits.length !== 6) return [];
  let at = 0;
  return [...order].map((unit) => digits.slice(at, (at += unit === 'Y' ? digits.length - 4 : 2)));
};

// ---- duplicates ----

export interface DuplicateOptions extends EditContext {
  readonly columns?: readonly number[];    // of the sheet, in which rows have to be the same. Default: all
  readonly header?: boolean;               // default: if the first row looks like one
}

// Takes out all rows of the list that say the same as one above them. Those below move up; a table gets shorter.
export function removeDuplicates(
  workbook: Workbook, selection: SheetSelection, options: DuplicateOptions = {},
): SheetCommand & { readonly removed: number } {
  const { index, sheet } = selected(workbook, selection), { range, header: guessed } = regionOf(workbook, selection, options);
  const { header = guessed } = options, first = range.top + (header ? 1 : 0), values = valuesOf(workbook, options);
  const { columns = Array.from({ length: range.right - range.left + 1 }, (_, i) => range.left + i) } = options;
  const data = { ...range, top: first }, none = { ...nothing(selection), removed: 0 };
  if (
    first > range.bottom || hasArrays(index, sheet, data, options) || hasMerges(workbook, select(index, data)) ||
    !fitsTables(sheet, data, false)
  ) return none;
  const seen = new Set<string>(), kept: number[] = [];
  for (let row = first; row <= range.bottom; row++) {
    const key = JSON.stringify(columns.map((column) => {
      const value = values.value(index, row, column) ?? '';
      return typeof value === 'string' ? value.toLowerCase() : [value];
    }));
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(row);
  }
  const removed = range.bottom - first + 1 - kept.length;
  if (!removed) return none;
  const last = range.bottom - removed, gone = { ...data, top: last + 1 };
  const table = tablesOf(sheet).find((here) => here.range.top === range.top && here.range.left === range.left);
  const { ops } = chain(workbook, selection,
    () => ({ ops: movedLines(index, sheet, data, kept.map((_, i) => first + i), kept, false), selection }),
    ({ sheets: { [index]: now } }) => ({
      ops: putCells(index, now!, Array.from(now!.grid.cells(gone), ([row, column, { format }]): CellChange =>
        [row, column, table ? null : cellWith(sheet, row, column, {}, format)])),
      selection,
    }),
    (book) => {
      if (!table) return nothing(selection);
      const { table: { totals }, range: whole } = table, now = book.sheets[index]!;
      // The totals follow what is left.
      const old = totals ? [...now.grid.cells({ ...whole, top: whole.bottom })] : [];
      const moved = old.flatMap(([row, column, cell]): CellChange[] => [[row, column, null], [last + 1, column, cell]]);
      return {
        ops: [...putCells(index, now, moved), ...setTableRange(index, table, { ...whole, bottom: whole.bottom - removed })], selection,
      };
    });
  return { ops, selection, removed };
}
