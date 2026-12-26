// Filters, sorting and tables. A sheet's filter is on the range that the hidden name _FilterDatabase has; a table has its
// own. What Excel 2007 added to both (lists of values, dates, colors) comes in records behind the old ones.
import type { AutoFilter, CellFormat, Comparison, FilterColumn, Scalar, SheetTable, SortState } from '../../model.ts';
import { generalText } from '../../number/index.ts';
import type { Grid } from '../../grid.ts';
import { parseRange, rangeName } from '../../refs.ts';
import type { Reader } from '../../../core/ole/biff/bytes.ts';
import type { Links } from '../../biff/formula/read.ts';
import { DATE_GROUPS, DYNAMIC_FILTERS, FILTER_COMPARISONS, ICON_SETS, SORT_BY, TOTALS } from '../../biff/rules.ts';
import { cellError, fromRk } from '../../../core/ole/biff/values.ts';
import { CALCULATED, columnFormula } from '../columns.ts';
import { readExtended } from '../differential.ts';
import { RECORD, type Records } from '../../../core/ole/biff/records.ts';
import type { Context, Handlers } from './context.ts';
import type { LinkReader } from './links.ts';
import type { SheetDraft } from './view.ts';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
interface Condition { readonly operator: Comparison; readonly value?: Scalar | undefined; readonly kind?: 'blanks' | 'filled' }
type Table = Mutable<Omit<SheetTable, 'columns' | 'filter'>>
  & {
    readonly columns: Mutable<SheetTable['columns'][number]>[];
    readonly filters: Record<number, FilterColumn>;
    readonly calculated: number[];         // the columns that have a formula
    hasFilter: boolean
  };

const textOf = (value: Scalar | undefined): string =>
  (typeof value === 'object' ? value.error : typeof value === 'number' ? generalText(value, 20) ?? String(value)
    : typeof value === 'boolean' ? String(value).toUpperCase() : value ?? '');

export function filterHandlers(
  sheet: SheetDraft, context: Context, links: Links, reader: LinkReader, differentials: readonly CellFormat[],
  filterRange: () => string | undefined,
): Handlers & { readonly end: (grid: Grid) => void } {
  const { text } = context, tables: Table[] = [], columns: Record<number, FilterColumn> = {};
  let isFiltered = false, filterSort: SortState | undefined;

  // AFDOper: what a cell is compared with. Where the text itself is depends on the record, and where its length is.
  const operand = (from: Reader, isLater = false): Condition & { length?: number } => {
    const type = from.u8(), operator = FILTER_COMPARISONS[from.u8()] ?? 'equal', value = from.sub(8);
    if (type === 2) return { operator, value: fromRk(value.i32()) };
    if (type === 4) return { operator, value: value.f64() };
    if (type === 6) return { operator, length: value.skip(isLater ? 0 : 4).u8(), value: '' };
    if (type === 8) {
      const code = value.u8();
      return { operator, value: value.u8() ? cellError(code) : code !== 0 };
    }
    return { operator, ...(type === 12 ? { kind: 'blanks' } : type === 14 ? { kind: 'filled' } : {}) };
  };

  const readColumn = (from: Reader): FilterColumn => {
    const flags = from.u16(), first = operand(from), second = operand(from);
    const conditions = [first, second].map(({ length, ...condition }): Condition =>
      (length ? { ...condition, value: text.characters(from, length) } : condition));
    if (flags & 0x10) {
      const limit = conditions[0]!.value;
      return {
        type: 'top', count: flags >> 7, ...(flags & 0x40 && { percent: true }), ...(!(flags & 0x20) && { bottom: true }),
        ...(typeof limit === 'number' && { limit }),
      };
    }
    return customColumn(conditions.filter(({ value, kind }) => value !== undefined || kind), !(flags & 3));
  };

  // One AutoFilter record is behind another's header in tables.
  const readOld = (from: Reader, into: Record<number, FilterColumn>): void => {
    const entry = from.u16(), column = readColumn(from);
    if (column.type !== 'none') into[entry] = column;
  };

  const readNew = (from: Reader, records: Records): void => {
    const entry = from.skip(12).u16(), hidden = from.u32() !== 0, type = from.u32(), dynamic = from.u32(), criteria = from.u32();
    const dates = from.u32();
    const table = from.skip(6).u32();
    const into = table === 0xffffffff ? columns : tables.find(({ id }) => id === String(table))?.filters;
    if (!into) return;
    const own = hidden ? { hiddenButton: true } : {};
    from.skip(16);
    if (type === 1 || type === 2) {
      into[entry] = { ...own, type: 'color', format: readExtended(from), ...(type === 2 && { cellColor: false }) };
    } else if (type === 3) {
      const set = from.u32(), icon = from.i32();
      into[entry] = { ...own, type: 'icon', set: ICON_SETS[set] ?? '', ...(icon >= 0 && { icon }) };
    } else if (criteria || dates || DYNAMIC_FILTERS[dynamic]) {
      const conditions: Condition[] = [], groups: ReturnType<typeof readDate>[] = [];
      for (let i = 0; i < criteria + dates && records.following === RECORD.ContinueFrt12; i++) {
        records.move();
        const part = records.reader(-1).skip(12);
        if (i < criteria) {
          const { length, ...condition } = operand(part, true);
          conditions.push(length ? { ...condition, value: text.characters(part, length) } : condition);
        } else groups.push(readDate(part));
      }
      into[entry] = (DYNAMIC_FILTERS[dynamic]
        ? { ...own, type: 'dynamic', kind: DYNAMIC_FILTERS[dynamic], ...limits(conditions.length ? customColumn(conditions, true) : into[entry]) }
        : { ...own, ...valuesColumn(conditions), ...(groups.length && { dates: groups }) }) as FilterColumn;
    } else if (hidden) into[entry] = { ...into[entry] ?? { type: 'none' }, hiddenButton: true };
  };

  const readSort = (from: Reader, records: Records): void => {
    const flags = from.skip(12).u16(), range = readLongRange(from), count = from.u32(), parent = from.u32();
    const keys: Mutable<SortState['keys']>[number][] = [];
    for (let i = 0; i < count && records.following === RECORD.ContinueFrt12; i++) {
      records.move();
      const part = records.reader(-1).skip(12), bits = part.u16(), by = SORT_BY[(bits >> 1) & 15] ?? 'value';
      const at = readLongRange(part), index = part.u32(), icon = part.i32();
      const length = part.i32(), custom = length > 0 ? text.characters(part, length) : '';
      const format = by === 'cellColor' || by === 'fontColor' ? differentials[index] : undefined;
      keys.push({
        range: at, ...(bits & 1 && { descending: true }), ...(by !== 'value' && { by }), ...(custom && { custom }),
        ...(format && { format }),
        ...(by === 'icon' && { icon: { set: ICON_SETS[index] ?? '3Arrows', ...(icon >= 0 && { id: icon }) } }),
      });
    }
    const sort: SortState = { range, ...(flags & 2 && { caseSensitive: true }), ...(flags & 1 && { byColumn: true }), keys };
    const kind = (flags >> 3) & 7;
    if (!keys.length) return;
    if (kind === 1) {
      const table = tables.find(({ id }) => id === String(parent));
      if (table) table.sort = table.header === false ? sort : belowHeadings(sort, table.range);
    } else if (kind === 2) filterSort = sort;
    else if (kind === 0) sheet.sort = sort;
  };

  const readTable = (from: Reader): void => {
    const top = from.skip(4).u16(), bottom = from.u16(), left = from.u16(), right = from.u16(), count = from.skip(7).u16();
    from.skip(6 + count * 8);
    const source = from.u32(), id = from.u32(), header = from.u32() !== 0, totals = from.u32() !== 0, size = from.skip(4).u32();
    const flags = from.skip(4).u32();
    from.skip(Math.max(size, 64) - 32);
    const name = text.long(from), length = from.u16(), isSingle = (flags & 0x200) !== 0;
    if (flags & 0x4000) text.long(from);
    if (flags & 0x100000) text.long(from);
    const table: Table = {
      id: String(id), name, range: rangeName({ top, bottom, left, right }), ...(!header && { header: false }),
      ...(totals && { totals: true }), columns: [], filters: {}, calculated: [],
      hasFilter: (flags & 2) !== 0,
    };
    if (isSingle) return;                  // one cell that is tied to an XML file
    tables.push(table);
    for (let i = 0; i < length; i++) readField(from, table, i, source, header);
  };

  const readField = (from: Reader, table: Table, index: number, source: number, header: boolean): void => {
    const total = TOTALS[from.skip(12).u32()], totalSize = from.u32(), flags = from.skip(4).u32(), insertSize = from.u32();
    const given = text.long(from.skip(4)), column: Table['columns'][number] = { name: text.long(from) || given };
    const totals = totalSize ? readExtended(from.sub(totalSize)) : undefined;
    const data = insertSize ? readExtended(from.sub(insertSize)) : undefined;
    table.columns.push(column);
    if (flags & CALCULATED) table.calculated.push(index);
    if (total) column.totalsFunction = total;
    if (totals || data) column.formats = { ...(data && { data }), ...(totals && { totals }) };
    if (table.hasFilter) {
      const size = from.u32(), own: typeof table.filters = {};
      if (size) readOld(from.skip(2).sub(size), own);
      else from.skip(2);
      for (const filter of Object.values(own)) table.filters[index] = filter; // it has the number of a column too, but Excel leaves that at 0
    }
    if (flags & 4) skipMap(from);
    if (flags & 8) from.skip(from.u16());
    if (flags & 0x80) {
      const size = from.u16(), formula = reader.formula(from, size, links);
      column.totalsFormula = formula;
    }
    if (flags & 0x400) column.totalsLabel = text.long(from);
    if (source === FROM_SERVER) throw new RangeError('The rest of a list from a server is not read');
    if (source === FROM_QUERY) from.skip(4);
    if (!header) {
      const size = from.u32();
      const format = size ? readExtended(from.sub(size)) : undefined;
      if (format) column.formats = { ...column.formats, header: format };
      if (flags & 0x200) text.long(from);
    }
    if (flags & 2 && !table.filters[index]) table.filters[index] = { type: 'none', hiddenButton: true };
  };

  // List12: what tables got in Excel 2007.
  const readTableMore = (from: Reader): void => {
    const kind = from.skip(12).u16(), id = String(from.u32()), table = tables.find((one) => one.id === id);
    if (!table) return;
    if (kind === 1) {
      const flags = from.u16(), name = text.long(from);
      table.style = {
        ...(name && { name }), ...(flags & 1 && { firstColumn: true }), ...(flags & 2 && { lastColumn: true }),
        ...(flags & 4 && { rowStripes: true }), ...(flags & 8 && { columnStripes: true }),
      };
    } else if (kind === 2) {
      const name = text.long(from), comment = from.left > 2 ? text.long(from) : '';
      if (name) table.name = name;
      if (comment) table.comment = comment;
    }
  };

  return {
    [RECORD.AutoFilterInfo]: () => { isFiltered = true; },
    [RECORD.AutoFilter]: (from) => readOld(from, columns),
    [RECORD.AutoFilter12]: readNew,
    [RECORD.SortData]: readSort,
    [RECORD.Feature11]: readTable,
    [RECORD.Feature12]: readTable,
    [RECORD.List12]: readTableMore,
    end: (grid) => {
      for (const table of tables) {
        for (const at of table.calculated) {
          const formula = columnFormula(grid, table, at);
          if (formula !== undefined) table.columns[at]!.formula = formula;
        }
      }
      const range = isFiltered ? filterRange() : undefined;
      const some = (filters: Record<number, FilterColumn>): Pick<AutoFilter, 'columns'> =>
        (Object.keys(filters).length ? { columns: filters } : {});
      if (range) sheet.filter = { range, ...some(columns), ...(filterSort && { sort: belowHeadings(filterSort, range) }) };
      if (tables.length) sheet.tables = tables.map(({ filters, hasFilter, calculated, totals, ...table }) => ({
        ...table, ...(totals && { totals }),
        ...(hasFilter && { filter: { range: totals ? withoutLast(table.range) : table.range, ...some(filters) } }),
      }));
    },
  };
}

const FROM_SERVER = 1, FROM_QUERY = 3;     // where a table's data are from

// Equal to one or the other of some values: a list, as the ones with check marks are.
function customColumn(conditions: readonly Condition[], and: boolean): FilterColumn {
  if (!conditions.length) return { type: 'none' };
  if (conditions.length === 1 && conditions[0]!.kind === 'filled') {
    return { type: 'custom', conditions: [{ operator: 'notEqual', value: ' ' }] };
  }
  const isList = conditions.every(({ operator, value, kind }) =>
    kind === 'blanks' || (operator === 'equal' && !(typeof value === 'string' && /[*?]/.test(value))));
  if (isList && (!and || conditions.length === 1)) return valuesColumn(conditions);
  return {
    type: 'custom', ...(and && conditions.length > 1 && { and: true }),
    conditions: conditions.map(({ operator, value }) => ({ operator, value: textOf(value) })),
  };
}
const valuesColumn = (conditions: readonly Condition[]): FilterColumn => ({
  type: 'values', values: conditions.flatMap(({ kind, value }) => (kind ? [] : [textOf(value)])),
  ...(conditions.some(({ kind }) => kind === 'blanks') && { blanks: true }),
});

// Filters such as 'this month' are with the old kind as the dates it was then.
function limits(old: FilterColumn | undefined): { value?: number; max?: number } {
  if (old?.type !== 'custom') return {};
  const [value, max] = old.conditions.map((condition) => Number(condition.value));
  return {
    ...(value !== undefined && Number.isFinite(value) && { value }), ...(max !== undefined && Number.isFinite(max) && { max }),
  };
}

function readDate(
  from: Reader,
): { group: string; year: number; month?: number; day?: number; hour?: number; minute?: number; second?: number } {
  const year = from.u16(), month = from.u16(), day = from.u32(), hour = from.u16(), minute = from.u16(), second = from.u16();
  const depth = from.skip(6).u32();
  const rest = Object.fromEntries(Object.entries({ month, day, hour, minute, second }).slice(0, depth));
  return { group: DATE_GROUPS[depth] ?? 'year', year, ...rest };
}

const readLongRange = (from: Reader): string =>
  rangeName({ top: from.u32(), bottom: from.u32(), left: from.u32(), right: from.u32() });
// What a filter or a table sorts has the headings with it here, and in the model it has not.
function belowHeadings(sort: SortState, around: string): SortState {
  const range = parseRange(sort.range), top = parseRange(around)?.top;
  return range && range.top === top && range.bottom > top ? { ...sort, range: rangeName({ ...range, top: top + 1 }) } : sort;
}

const withoutLast = (range: string): string => range.replace(/(?<!\d)\d+$/, (row) => String(Number(row) - 1));

// Where a column is in an XML file: a count, and for each flags, a map's number and a path.
function skipMap(from: Reader): void {
  for (let count = from.u16(); count > 0; count--) {
    from.skip(8);
    const length = from.u16();
    from.skip(from.u8() & 1 ? length * 2 : length);
  }
}
