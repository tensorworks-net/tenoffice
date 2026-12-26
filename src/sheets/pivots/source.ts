// The data that pivot tables are made of, field by field: from the cells it is in, or the records that a file has of it.
import { scanXml } from '../../core/package/xml.ts';
import { isRichText, plainText } from '../../core/text/text.ts';
import { formatOf, resolveFormat } from '../format.ts';
import type { CellRange } from '../grid.ts';
import type { PivotCache, PivotValue, Sheet, Workbook } from '../model.ts';
import { isDateCode } from '../number/index.ts';
import { areaOf, parseRange, sameName, scanPrefix, areaName } from '../refs.ts';
import { itemKey } from './values.ts';

export interface PivotColumn {
  readonly name: string;
  readonly values: readonly PivotValue[];  // of each record
  readonly dates?: boolean;
  readonly number?: string;                // format code of its first number
  readonly counts?: readonly number[];     // for the records of calculated items: how many the value stands for
}
export interface PivotData {
  readonly count: number;
  readonly given?: number;                 // those from this one on are of calculated items
  readonly columns: readonly PivotColumn[];
}
export type ValueAt = (sheet: number, row: number, column: number) => PivotValue | undefined;

// ---- from cells ----

export interface SourcePlace {
  readonly sheet: number;
  readonly range: CellRange;               // with the names of the fields in its first row, unless there are
  readonly names?: readonly string[];      // of a table whose header is not shown
}

// Where the data is: a range, a table, or a name that stands for one of them. Undefined if it is not in the workbook.
export function sourcePlace(workbook: Workbook, source: string | undefined, home = 0): SourcePlace | undefined {
  if (source === undefined) return undefined;
  const { sheets, names } = workbook,
    prefix = scanPrefix(source, 0),
    what = source
      .slice(prefix?.end ?? 0)
      .replaceAll('$', '')
      .trim();
  if (prefix?.sheet.book !== undefined) return undefined;
  const sheet = prefix?.sheet.sheet === undefined ? home : sheets.findIndex(({ name }) => sameName(name, prefix.sheet.sheet!)),
    range = parseRange(what);
  if (range && (prefix || !sheets.some(({ tables = [] }) => tables.some(({ name }) => sameName(name, what))))) return sheets[sheet] && { sheet, range };
  // Tables[Price] is a column of one, with its name.
  const [, tableName = what, part = ''] = /^([^[\]]+)\[(.*)\]$/s.exec(what) ?? [];
  for (const [index, { tables = [] }] of sheets.entries()) {
    const table = tables.find(({ name }) => sameName(name, tableName)), whole = table && parseRange(table.range);
    if (!whole) continue;
    const column = table.columns.findIndex(({ name }) => sameName(name, part)), { top, left, right, bottom } = whole;
    const fields = table.columns.map(({ name }) => name);
    return {
      sheet: index,
      ...(table.header === false && { names: column < 0 ? fields : [fields[column]!] }),
      range: {
        top,
        bottom: table.totals ? bottom - 1 : bottom,
        left: column < 0 ? left : left + column,
        right: column < 0 ? right : left + column,
      },
    };
  }
  const own = names.filter(({ name }) => sameName(name, what)),
    found =
      own.find(({ sheet: id }) => id !== undefined && id === sheets[sheet]?.id) ??
      own.find(({ sheet: id }) => id === undefined) ??
      own[0];
  return found && !sameName(found.formula, source) && !/[()]/.test(found.formula)
    ? sourcePlace({ ...workbook, names: names.filter((one) => one !== found) }, found.formula, sheet < 0 ? home : sheet)
    : undefined;
}

// How a cache names a range.
export const sourceName = (sheet: Sheet, range: CellRange): string => areaName(areaOf(range, false, { sheet: sheet.name }));

// Of whole columns, Excel sees one of the rows after the last one that has something in it.
export function readSource(workbook: Workbook, { sheet: index, range, names: given }: SourcePlace, valueAt?: ValueAt): PivotData {
  const sheet = workbook.sheets[index]!, { grid } = sheet, head = given ? range.top - 1 : range.top;
  let used = head;
  for (const [row, , { value, formula }] of grid.cells(range))
    if ((value !== undefined || formula !== undefined) && row > used) used = row;
  const bottom = Math.min(range.bottom, used + 1), first = head + 1, count = Math.max(0, bottom - head);
  const read = (row: number, column: number): PivotValue => {
    const value = valueAt ? valueAt(index, row, column) : grid.cell(row, column)?.value;
    return value === undefined ? null : isRichText(value) ? plainText(value) : value;
  };
  const width = range.right - range.left + 1,
    lists = Array.from({ length: width }, () => Array.from<PivotValue>({ length: count }).fill(null));
  const kinds: { dates?: boolean; number?: string }[] = Array.from({ length: width }, () => ({})),
    codes = new Map<object, string>();
  if (valueAt) for (let i = 0; i < count; i++) for (let c = 0; c < width; c++) lists[c]![i] = read(first + i, range.left + c);
  for (const [row, column, { value, format }] of grid.cells({ ...range, top: first, bottom })) {
    const c = column - range.left,
      i = row - first,
      own = value === undefined ? null : isRichText(value) ? plainText(value) : value,
      kind = kinds[c]!;
    if (!valueAt) lists[c]![i] = own;
    if (kind.number !== undefined || typeof lists[c]![i] !== 'number') continue;
    const look = format ?? formatOf(sheet, row, column);
    let code = look && codes.get(look);
    if (code === undefined) {
      code = resolveFormat(workbook, look).number ?? 'General';
      if (look) codes.set(look, code);
    }
    kind.number = code;
    if (isDateCode(code)) kind.dates = true;
  }
  const names = given ?? fieldNames(
    lists.map((_, c) => {
      const name = read(range.top, range.left + c);
      return name === null ? '' : typeof name === 'object' ? name.error : String(name);
    }),
  );
  return {
    count,
    columns: lists.map((values, c) => ({
      name: names[c]!,
      values,
      ...(kinds[c]!.dates && { dates: true }),
      ...(kinds[c]!.number !== undefined && kinds[c]!.number !== 'General' && { number: kinds[c]!.number }),
    })),
  };
}

// Each has a name of its own, for Excel wants that.
function fieldNames(names: readonly string[]): string[] {
  const taken = new Set<string>();
  return names.map((name, i) => {
    const base = name || `Field${i + 1}`;
    let own = base;
    for (let next = 2; taken.has(own.toLowerCase()); next++) own = base + next;
    taken.add(own.toLowerCase());
    return own;
  });
}

// ---- from records ----

// `readers` turn an element into what it stands for: see xlsx/pivots.ts. Undefined if the file kept none.
export interface RecordsReader {
  readonly shared: readonly (readonly PivotValue[])[]; // for each field of the data
  readonly value: (name: string, text: string) => PivotValue;
}
export function readRecords({ fields, records }: PivotCache, { shared, value }: RecordsReader): PivotData | undefined {
  if (records === undefined) return undefined;
  const own = fields.flatMap(({ formula, group }, i) => (formula !== undefined || (group && group.of !== i) ? [] : [i]));
  const lists: PivotValue[][] = own.map(() => []);
  let count = 0, at = 0, depth = 0;
  scanXml(records, {
    open(name, { v: text = '' }) {
      depth++;
      if (depth === 2) at = 0;
      if (depth === 3) lists[at++]?.push(name === 'x:x' ? shared[own[at - 1]!]?.[Number(text)] ?? null : value(name, text));
    },
    close() {
      depth--;
      if (depth !== 1) return;
      count++;
      for (const list of lists) if (list.length < count) list.push(null);
    },
  });
  return {
    count,
    columns: own.map((field, i) => ({
      name: fields[field]!.name,
      values: lists[i]!,
      ...(fields[field]!.dates && { dates: true }),
      ...(fields[field]!.number !== undefined && { number: fields[field]!.number }),
    })),
  };
}

// ---- items ----

// A column by its items: for each record the place of its value among them.
export interface CodedColumn {
  readonly items: readonly PivotValue[];
  readonly codes: Int32Array;
}

// `known` come first, in their order, whether they are there or not.
export function coded(values: readonly PivotValue[], known: readonly PivotValue[] = []): CodedColumn {
  const items: PivotValue[] = [...known],
    places = new Map(items.map((item, i) => [itemKey(item), i])),
    quick = new Map<PivotValue, number>();
  const codes = new Int32Array(values.length);
  values.forEach((value, i) => {
    let place = quick.get(value);
    if (place === undefined) {
      const key = itemKey(value);
      place = places.get(key);
      if (place === undefined) places.set(key, (place = items.push(value) - 1));
      quick.set(value, place);
    }
    codes[i] = place;
  });
  return { items, codes };
}
