// Pivot tables that come from other formats, or that were made here: they have no XML to write again. The file then says what
// they are of and which fields are where, and that whoever opens it is to work them out.
import { entryOf } from '../../core/entries.ts';
import { xml, type XmlElement } from '../../core/package/xml.ts';
import { isRichText, plainText } from '../../core/text/text.ts';
import type { PivotCache, PivotTable, Scalar, Workbook } from '../model.ts';
import { parseRange, scanPrefix } from '../refs.ts';
import { escapeInline, flag, text, writeFields, type Fields } from './fields.ts';

const VALUES = -2;                         // stands for the names of the data fields, among the fields of rows or columns
const FUNCTIONS: Readonly<Record<string, string>> = { sum: 'Sum', count: 'Count', average: 'Average', max: 'Max', min: 'Min', product: 'Product', countNums: 'Count', stdDev: 'StdDev', stdDevp: 'StdDevp', var: 'Var', varp: 'Varp' };
const STYLE: Fields<NonNullable<PivotTable['style']>> = {
  name: ['name', text], rowHeaders: ['showRowHeaders', flag], columnHeaders: ['showColHeaders', flag], rowStripes: ['showRowStripes', flag], columnStripes: ['showColStripes', flag],
};
const list = (name: string, items: readonly XmlElement[]): XmlElement | undefined => (items.length ? xml(name, { count: items.length }, items) : undefined);

// ---- the data ----

// The names of the fields: what the cache says, or else the first row of the data. Each has a name of its own, for Excel wants that.
export function fieldNames({ fields, source }: PivotCache, workbook: Workbook): string[] {
  const taken = new Set<string>();
  return (fields.length ? fields.map(({ name }) => name) : headersOf(source, workbook)).map((name, i) => {
    const base = name || `Field${i + 1}`;
    let own = base;
    for (let next = 2; taken.has(own.toLowerCase()); next++) own = base + next;
    taken.add(own.toLowerCase());
    return own;
  });
}

function headersOf(source: string | undefined, { sheets }: Workbook): string[] {
  const prefix = source === undefined ? undefined : scanPrefix(source, 0), what = source?.slice(prefix?.end ?? 0).replaceAll('$', '') ?? '';
  const table = sheets.flatMap(({ tables = [] }) => tables).find(({ name }) => name.toLowerCase() === what.toLowerCase());
  if (table) return table.columns.map(({ name }) => name);
  const range = parseRange(what), sheet = sheets.find(({ name }) => name === prefix?.sheet.sheet);
  if (!range || !sheet) return [];
  return Array.from({ length: range.right - range.left + 1 }, (_, i) => {
    const value = sheet.grid.cell(range.top, range.left + i)?.value;
    return value === undefined ? '' : isRichText(value) ? plainText(value) : typeof value === 'object' ? value.error : String(value);
  });
}

// The items of a field that rows, columns or pages go by. Dates are left to who opens the file, for here they are texts.
const itemsOf = (cache: PivotCache, field: number): readonly (Scalar | null)[] => {
  const items = cache.fields[field]?.items ?? [];
  return items.some((item) => typeof item === 'string' && /^\d{4}-\d\d-\d\dT/.test(item)) ? [] : items;
};

// `place` says where the data is.
export function newPivotCache(cache: PivotCache, names: readonly string[], place: XmlElement): XmlElement {
  return xml('x:pivotCacheDefinition', { saveData: false, refreshOnLoad: true, refreshedVersion: 4, minRefreshableVersion: 3, createdVersion: 4 }, xml('x:cacheSource', { type: 'worksheet' }, place),
    list('x:cacheFields', names.map((name, i) => xml('x:cacheField', { name: escapeInline(name), numFmtId: 0 }, sharedItems(itemsOf(cache, i))))));
}

function sharedItems(items: readonly (Scalar | null)[]): XmlElement {
  const numbers = items.filter((item) => typeof item === 'number'), hasBlank = items.includes(null), hasTexts = items.some((item) => typeof item !== 'number' && item !== null);
  const kinds = !items.length ? {} : {
    ...(!hasTexts && !hasBlank && { containsSemiMixedTypes: false }), ...(!hasTexts && { containsString: false }), ...(hasBlank && { containsBlank: true }), ...(numbers.length > 0 && hasTexts && { containsMixedTypes: true }),
    ...(numbers.length > 0 && { containsNumber: true, ...(numbers.every(Number.isInteger) && { containsInteger: true }), minValue: Math.min(...numbers), maxValue: Math.max(...numbers) }), count: items.length,
  };
  return xml('x:sharedItems', kinds, items.map((item) => item === null ? xml('x:m') : typeof item === 'number' ? xml('x:n', { v: item }) : typeof item === 'boolean' ? xml('x:b', { v: item })
    : typeof item === 'object' ? xml('x:e', { v: item.error }) : xml('x:s', { v: escapeInline(item) })));
}

// ---- the table ----

// `idOf` gives the number of a format code.
export function newPivotTable(pivot: PivotTable, cache: PivotCache, names: readonly string[], cacheId: number, idOf: (code: string) => number): XmlElement {
  const isField = (field: number): boolean => field === VALUES || names[field] !== undefined, { rowFields = [], columnFields = [], pageFields = [], dataFields = [], style } = pivot;
  const rows = rowFields.filter(isField), pages = pageFields.filter(isField), data = dataFields.filter(({ field }) => names[field] !== undefined);
  const columns = [...columnFields.filter(isField), ...(data.length > 1 && !rows.includes(VALUES) && !columnFields.includes(VALUES) ? [VALUES] : [])];
  const taken = new Set(names.map((name) => name.toLowerCase()));
  const dataName = ({ name, field, function: summary = 'sum' }: (typeof data)[number]): string => {
    let own = name || `${entryOf(FUNCTIONS, summary) ?? 'Sum'} of ${names[field]}`;
    while (taken.has(own.toLowerCase())) own += ' '; // Excel does the same, for a field of the data has that name
    taken.add(own.toLowerCase());
    return own;
  };
  const axisOf = (field: number): string | undefined => (rows.includes(field) ? 'axisRow' : columns.includes(field) ? 'axisCol' : pages.includes(field) ? 'axisPage' : undefined);
  const fields = names.map((_, i) => {
    const axis = axisOf(i), items = axis === undefined ? [] : [...itemsOf(cache, i).map((_, x) => xml('x:item', { x })), xml('x:item', { t: 'default' })];
    return xml('x:pivotField', { axis, dataField: data.some(({ field }) => field === i) || undefined, showAll: false }, list('x:items', items));
  });
  return xml('x:pivotTableDefinition', {
    name: escapeInline(pivot.name), cacheId, applyNumberFormats: false, applyBorderFormats: false, applyFontFormats: false, applyPatternFormats: false, applyAlignmentFormats: false, applyWidthHeightFormats: true,
    dataCaption: 'Values', updatedVersion: 4, minRefreshableVersion: 3, useAutoFormatting: true, itemPrintTitles: true, createdVersion: 4, indent: 0, outline: true, outlineData: true, multipleFieldFilters: false,
  },
    xml('x:location', {
      ref: pivot.range, firstHeaderRow: columns.length && !(columns.length === 1 && columns[0] === VALUES) ? 1 : data.length > 1 ? 0 : 1, firstDataRow: columns.some((field) => field !== VALUES) ? 2 : 1, firstDataCol: rows.length ? 1 : 0,
      ...(pages.length && { rowPageCount: pages.length, colPageCount: 1 }),
    }),
    list('x:pivotFields', fields), list('x:rowFields', rows.map((x) => xml('x:field', { x }))), list('x:colFields', columns.map((x) => xml('x:field', { x }))),
    list('x:pageFields', pages.map((fld) => xml('x:pageField', { fld, hier: -1 }))),
    list('x:dataFields', data.map((one) => xml('x:dataField', { name: escapeInline(dataName(one)), fld: one.field, ...(one.function && one.function !== 'sum' && { subtotal: one.function }), baseField: 0, baseItem: 0, numFmtId: one.number && idOf(one.number) }))),
    xml('x:pivotTableStyleInfo', { name: 'PivotStyleLight16', showRowHeaders: true, showColHeaders: true, showRowStripes: false, showColStripes: false, showLastColumn: true, ...(style && { ...OFF, ...writeFields(style, STYLE) }) }));
}
const OFF = { showRowHeaders: false, showColHeaders: false };
