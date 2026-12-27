// Filters, sorting and tables: the opposite of read/filters.ts. Which rows a filter hides is said by the rows.
import type { Scalar, Sheet, SheetTable, SortState, AutoFilter, FilterColumn } from '../../model.ts';
import { parseRange } from '../../refs.ts';
import type { CellRange, Grid } from '../../grid.ts';
import { bytesOf, type Writer } from '../../../core/ole/biff/bytes.ts';
import { DATE_GROUPS, DYNAMIC_FILTERS, FILTER_COMPARISONS, ICON_SETS, SORT_BY, TOTALS } from '../../biff/rules.ts';
import { errorCode } from '../../../core/ole/biff/values.ts';
import { CALCULATED, isInCells } from '../columns.ts';
import { writeExtended } from '../differential.ts';
import { RECORD, type RecordWriter } from '../../../core/ole/biff/records.ts';
import { writeCharacters, writeLong } from '../../../core/ole/biff/text.ts';
import { tied, type RuleTarget } from './conditions.ts';
import { fits, writeRange } from './ranges.ts';
import { future } from './styles.ts';

const NO_TABLE = 0xffffffff, NO_STYLE = 0xffffffff;
const EMPTY = 0x0c, FILLED = 0x0e;         // kinds of values that filters compare with
const FIXED_PART = 64;                     // of a table, in bytes

interface Condition {
  readonly operator: number;
  readonly value?: Scalar | undefined;
  readonly kind?: typeof EMPTY | typeof FILLED
}

const EQUAL = 2, NOT_EQUAL = 5;
const isPattern = (value: Scalar | undefined): boolean => typeof value === 'string' && /[*?]/.test(value);

// AFDOper: ten bytes. A text itself comes behind, in the order of the conditions. How long it is stands first in the records of Excel 2007,
// whose texts have no wildcards, and last in the old ones.
function writeCondition(out: Writer, condition: Condition | undefined, isLater = false): void {
  if (!condition) return void out.zeros(10);
  const { operator, value, kind } = condition, start = (type: number): Writer => out.u8(type).u8(operator);
  if (kind) start(kind).zeros(8);
  else if (typeof value === 'number') start(4).f64(value);
  else if (typeof value === 'string' && isLater) start(6).u8(Math.min(value.length, 255)).u8(1).zeros(6);
  else if (typeof value === 'string') start(6).u32(0).u8(Math.min(value.length, 255)).u8(isPattern(value) ? 0 : 1).u16(0);
  else if (typeof value === 'boolean') start(8).u8(value ? 1 : 0).u8(0).zeros(6);
  else if (value) start(8).u8(errorCode(value.error)).u8(1).zeros(6);
  else start(0).zeros(8);
}
const writeTexts = (out: Writer, conditions: readonly Condition[]): void => {
  for (const { value } of conditions) if (typeof value === 'string') writeCharacters(out, value.slice(0, 255));
};

// What people see in a filter is text; comparisons are with what it stands for.
const parsed = (text: string): Scalar => (text.trim() !== '' && Number.isFinite(Number(text)) ? Number(text) : text);

function conditionsOf(column: FilterColumn): readonly Condition[] {
  if (column.type === 'values') {
    return [
      ...column.values.map((value) => (value ? { operator: EQUAL, value } : { operator: EQUAL, kind: EMPTY } as const)),
      ...(column.blanks ? [{ operator: EQUAL, kind: EMPTY } as const] : []),
    ];
  }
  if (column.type === 'dynamic') {
    const { value, max } = column;
    return [
      ...(value === undefined ? [] : [{ operator: 6, value }]), ...(max === undefined ? [] : [{ operator: 1, value: max }]),
    ];
  }
  if (column.type !== 'custom') return [];
  return column.conditions.map(({ operator, value }) => {
    const number = FILTER_COMPARISONS.indexOf(operator);
    return number === NOT_EQUAL && value === ' ' ? { operator: number, kind: FILLED }
      : { operator: number, value: number === EQUAL || number === NOT_EQUAL ? value : parsed(value) };
  });
}

// The content of an AutoFilter record, or undefined if this column has nothing that fits in one. That what a filter by a kind of dates or
// averages comes to would fit does not help: Excel then takes it for a comparison.
function oldColumn(index: number, column: FilterColumn): Uint8Array | undefined {
  if (column.type === 'top') {
    const { count, percent, bottom, limit } = column;
    const flags = 0x10 | (bottom ? 0 : 0x20) | (percent ? 0x40 : 0) | (Math.min(count, 500) << 7);
    return bytesOf((out) => {
      writeCondition(out.u16(index).u16(flags), limit === undefined ? undefined : { operator: bottom ? 3 : 6, value: limit });
      writeCondition(out, undefined);
    });
  }
  const conditions = column.type === 'dynamic' ? [] : conditionsOf(column);
  if (!conditions.length || conditions.length > 2 || (column.type === 'values' && column.dates?.length)) return undefined;
  const isOr = column.type === 'values' || (column.type === 'custom' && !column.and);
  const isSimple = ({ operator, value, kind }: Condition): boolean =>
    kind !== undefined || (operator === EQUAL && typeof value === 'string' && !isPattern(value));
  return bytesOf((out) => {
    out.u16(index).u16((isOr && conditions.length > 1 ? 1 : 0)
      | conditions.reduce((bits, condition, i) => bits | (isSimple(condition) ? 4 << i : 0), 0));
    writeCondition(out, conditions[0]);
    writeCondition(out, conditions[1]);
    writeTexts(out, conditions);
  });
}

function writeNewColumn(
  records: RecordWriter, { styles }: RuleTarget, index: number, column: FilterColumn, range: CellRange, table: number,
): void {
  const dynamic = column.type === 'dynamic'
    ? Number(Object.entries(DYNAMIC_FILTERS).find(([, kind]) => kind === column.kind)?.[0] ?? 0) : 0;
  const conditions = column.type === 'values' || column.type === 'dynamic' ? conditionsOf(column) : [];
  const dates = column.type === 'values' ? column.dates ?? [] : [];
  const kind = column.type === 'color' ? (column.cellColor === false ? 2 : 1) : column.type === 'icon' ? 3 : 0;
  tied(records, RECORD.AutoFilter12, range, (out) => {
    out.u16(index).u32(column.hiddenButton ? 1 : 0).u32(kind).u32(dynamic).u32(conditions.length).u32(dates.length)
      .u16(table === NO_TABLE ? 8 : 0).u32(0).u32(table).zeros(16);
    if (column.type === 'color') writeExtended(out, column.format ?? {}, styles.color);
    else if (column.type === 'icon') {
      out.u32(Math.max(0, (ICON_SETS as readonly string[]).indexOf(column.set))).u32((column.icon ?? -1) >>> 0);
    }
  });
  for (const condition of conditions) {
    tied(records, RECORD.ContinueFrt12, range, (out) => { writeCondition(out, condition, true); writeTexts(out, [condition]); });
  }
  for (const { group, year, month = 1, day = 1, hour = 0, minute = 0, second = 0 } of dates) {
    const depth = Math.max(0, (DATE_GROUPS as readonly string[]).indexOf(group));
    tied(records, RECORD.ContinueFrt12, range,
      (out) => out.u16(year).u16(month).u32(day).u16(hour).u16(minute).u16(second).u16(0).u32(0).u32(depth));
  }
}

// A hidden button alone is in its drawing or table field. Excel treats even an empty AutoFilter as a criterion.
const needsMore = (column: FilterColumn, old: Uint8Array | undefined): boolean =>
  column.type !== 'none' && (!old || column.hiddenButton === true || column.type === 'dynamic' || column.type === 'color' || column.type === 'icon');
// The old record of a column, which can be empty: without one Excel leaves out the new one, of a sheet as of a table.
function oldOrEmpty(index: number, column: FilterColumn): Uint8Array | undefined {
  const old = oldColumn(index, column);
  return old ?? (needsMore(column, old) ? bytesOf((out) => out.u16(index).u16(0).zeros(20)) : undefined);
}

function writeColumns(
  records: RecordWriter, target: RuleTarget, { columns = {} }: AutoFilter, range: CellRange, table: number,
): void {
  for (const [key, column] of Object.entries(columns)) {
    const index = Number(key), old = oldOrEmpty(index, column);
    if (old && table === NO_TABLE) records.record(RECORD.AutoFilter, (out) => out.bytes(old)); // a table has it in its own record
    if (needsMore(column, oldColumn(index, column))) writeNewColumn(records, target, index, column, range, table);
  }
}

// What a filter or a table sorts has the headings with it in this format (`header`: their row).
function writeSort(records: RecordWriter, { styles }: RuleTarget, sort: SortState, parent: 0 | 1 | 2, table = 0, header?: number): void {
  const rows = parseRange(sort.range), range = rows && header === rows.top - 1 ? { ...rows, top: header } : rows;
  const keys = sort.keys.flatMap((key) => { const at = parseRange(key.range); return at && fits(at) ? [{ ...key, at }] : []; });
  if (!range || !fits(range) || !keys.length) return;
  const place = (out: Writer, { top, bottom, left, right }: CellRange): Writer =>
    out.u32(top).u32(Math.min(bottom, 0xffff)).u32(left).u32(Math.min(right, 0xff));
  future(records, RECORD.SortData,
    (out) => place(out.u16((sort.byColumn ? 1 : 0) | (sort.caseSensitive ? 2 : 0) | (parent << 3)), range).u32(keys.length)
      .u32(table));
  for (const { at, descending, by = 'value', custom = '', format, icon } of keys) {
    tied(records, RECORD.ContinueFrt12, undefined, (out) => {
      place(out.u16((descending ? 1 : 0) | (SORT_BY.indexOf(by) << 1)), at);
      if (by === 'icon') {
        out.u32(Math.max(0, (ICON_SETS as readonly string[]).indexOf(icon?.set ?? ''))).u32((icon?.id ?? -1) >>> 0);
      } else {
        out.u32(format ? styles.differential(format) : 0).u32(0);
      }
      out.u32(custom.length);
      if (custom) writeCharacters(out, custom);
    });
  }
}

export function writeFilter(target: RuleTarget, { filter, sort, grid }: Pick<Sheet, 'filter' | 'sort' | 'grid'>): void {
  const { records } = target, range = filter && parseRange(filter.range);
  if (range && fits(range) && filter) {
    const hasCriteria = Object.values(filter.columns ?? {}).some((column) => column.type !== 'none');
    const isFiltered = hasCriteria && grid.rowInfos.some(({ at, count, info }) => info.hidden && at <= range.bottom && at + count > range.top);
    if (isFiltered) records.record(RECORD.FilterMode);
    records.value(RECORD.AutoFilterInfo, Math.min(range.right, 0xff) - range.left + 1);
    writeColumns(records, target, filter, range, NO_TABLE);
    if (filter.sort) writeSort(records, target, filter.sort, 2, 0, range.top);
  }
  if (sort) writeSort(records, target, sort, 0);
}

// ---- tables ----

export function writeTables(
  target: RuleTarget, { tables = [], grid }: Pick<Sheet, 'tables' | 'grid'>, index: number, numberOf: (table: SheetTable) => number,
): void {
  const { records } = target, known = tables.flatMap((table) => {
    const range = parseRange(table.range);
    return range && range.bottom <= 0xffff && range.right <= 0xff && table.columns.length === range.right - range.left + 1
      ? [{ table, range, id: numberOf(table) }] : [];
  });
  if (!known.length) return;
  future(records, RECORD.FeatHdr11,
    (out) => out.u16(5).u8(1).u32(0xffffffff).u32(0xffffffff).u32(Math.max(...known.map(({ id }) => id)) + 1).u16(0));
  for (const { table, range, id } of known) writeTable(target, grid, table, range, id, index);
}

function writeTable(
  target: RuleTarget, grid: Grid, table: SheetTable, range: CellRange, id: number, index: number,
): void {
  const { records } = target, { name, columns, filter, sort, style, comment } = table, header = table.header !== false;
  // Only the later of the two records has room for the texts and formulas of a row of totals
  const type = !header || columns.some(({ totalsLabel, totalsFormula }) => totalsLabel || totalsFormula) ? RECORD.Feature12
    : RECORD.Feature11;
  tied(records, type, range, (out) => {
    // The length of what follows is 0 for tables. Excel does not open a file that says it.
    writeRange(out.u16(5).u8(0).u32(0).u16(1).u32(0).u16(0), range);
    out.u32(0).u32(id).u32(header ? 1 : 0).u32(table.totals ? 1 : 0).u32(columns.length + 1).u32(FIXED_PART).u16(0).u16(0);
    out.u32((filter ? 6 : 0) | (table.totals ? 0x40 : 0) | (0xc << 16)).zeros(FIXED_PART - 32);
    writeLong(out, name).u16(columns.length);
    columns.forEach((_, i) => writeField(out, target, grid, table, i, index));
  });
  const more = (kind: number, write: (out: Writer) => unknown): void =>
    future(records, RECORD.List12, (out) => write(out.u16(kind).u32(id)));
  more(0, (out) => out.u32(0).u32(NO_STYLE).u32(0).u32(NO_STYLE).u32(0).u32(NO_STYLE).u32(0).u32(0).u32(0));
  if (filter) writeColumns(records, target, filter, range, id);          // behind the others Excel leaves them out
  if (style) {
    const { firstColumn, lastColumn, rowStripes, columnStripes } = style;
    more(1, (out) =>
      writeLong(out.u16((firstColumn ? 1 : 0) | (lastColumn ? 2 : 0) | (rowStripes ? 4 : 0) | (columnStripes ? 8 : 0)),
        style.name ?? ''));
  }
  more(2, (out) => writeLong(writeLong(out, ''), comment ?? ''));
  if (sort) writeSort(records, target, sort, 1, id, header ? range.top : undefined);
}

function writeField(
  out: Writer, { links, styles, losses }: RuleTarget, grid: Grid, table: SheetTable, at: number, index: number,
): void {
  const { name, formula: calculated, totalsFunction, totalsLabel, totalsFormula, formats = {} } = table.columns[at]!;
  const filter = table.filter?.columns?.[at];
  const format = (value: typeof formats.data): Uint8Array =>
    (value ? bytesOf((out) => writeExtended(out, value, styles.color)) : new Uint8Array(0));
  const totals = format(formats.totals), data = format(formats.data);
  const formula = totalsFormula ? links.formula(totalsFormula, index, { as: 'V' }) : undefined;
  const total = formula ? 9 : Math.max(0, (TOTALS as readonly (string | undefined)[]).indexOf(totalsFunction));
  const label = total ? undefined : totalsLabel;
  const isKept = calculated !== undefined && isInCells(grid, table, at);
  if (calculated !== undefined && !isKept) losses.add('columns');
  out.u32(at + 1).u32(0).u32(0).u32(total).u32(totals.length).u32(NO_STYLE);
  out.u32((table.filter ? 1 : 0) | (filter?.hiddenButton ? 2 : 0) | (formula ? 0x80 : 0) | (label ? 0x400 : 0)
    | (isKept ? CALCULATED : 0)).u32(data.length).u32(NO_STYLE);
  writeLong(writeLong(out, name), name).bytes(totals).bytes(data);
  if (table.filter) {
    const old = filter && oldOrEmpty(at, filter);
    out.u32(old?.length ?? 0).u16(0);
    if (old) out.bytes(old);
  }
  if (formula) out.u16(formula.tokens.length).bytes(formula.tokens).bytes(formula.extra);
  if (label) writeLong(out, label);
  if (table.header === false) {
    const look = format(formats.header);
    out.u32(look.length).bytes(look);
  }
}
