// DataPilot tables (§9.6). Keep the ODF definition for a native save. For a
// range with one measure, build the cache and the two axes from the source
// and the displayed labels. A conversion must not refresh or overwrite cells.
import { setEntry } from '../../core/entries.ts';
import { limit } from '../../core/limits.ts';
import { parseAddress, splitAddresses, toAddresses } from '../../core/odf/addresses.ts';
import { boolean } from '../../core/odf/values.ts';
import { child, elements, serialize, type XmlElement } from '../../core/package/xml.ts';
import type { CellRange, Grid } from '../grid.ts';
import { plainValue } from '../layout/environment.ts';
import type { PivotCache, PivotCacheField, PivotField, PivotFunction, PivotLine, PivotTable, PivotValue, Sheet, Workbook } from '../model.ts';
import { FUNCTION_NAMES } from '../pivots/fields.ts';
import { coded, readSource, sourceName } from '../pivots/source.ts';
import { itemKey } from '../pivots/values.ts';
import { cellName, parseCell, parseRange, rangeName } from '../refs.ts';

// A sheet rename or structural edit changes the model's ranges. ODF also
// includes the filter button and spacer above the table in its target range.
export function writtenPivot(kept: XmlElement, pivot: PivotTable, sheet: string, source: string | undefined): XmlElement {
  const before = parseAddress(kept.attributes['table:target-range-address']);
  const old = before && parseRange(before.cells.replaceAll('$', '')), range = parseRange(pivot.range);
  const address = toAddresses(source), data = child(kept, 'table:source-cell-range');
  if (!pivot.cache || !old || !range || !address || !data) return kept;
  const filter = boolean(kept.attributes['table:show-filter-button']) !== false;
  const top = filter && range.top >= 2 ? range.top - 2 : range.top;
  const target = toAddresses(rangeName({ ...range, top }), sheet)!;
  const moved = target !== kept.attributes['table:target-range-address'];
  if (!moved && pivot.name === kept.attributes['table:name'] && address === data.attributes['table:cell-range-address']) return kept;
  const buttons = moved && kept.attributes['table:buttons'] && splitAddresses(kept.attributes['table:buttons']).flatMap((button) => {
    const place = parseAddress(button), cell = place && parseCell(place.cells.replaceAll('$', ''));
    if (!cell) return [];
    const row = cell.row - old.top + range.top - (filter ? 2 : 0), column = cell.column - old.left + range.left;
    if (row < top || row > range.bottom || column < range.left || column > range.right) return [];
    return toAddresses(cellName(row, column), sheet) ?? [];
  });
  return {
    ...kept,
    attributes: {
      ...kept.attributes, 'table:name': pivot.name, 'table:target-range-address': target,
      ...(filter && range.top < 2 && { 'table:show-filter-button': 'false' }),
      ...(buttons && { 'table:buttons': buttons.join(' ') }),
    },
    children: kept.children.map((node) => node === data
      ? { ...data, attributes: { ...data.attributes, 'table:cell-range-address': address } }
      : node),
  };
}

export function withPivots(book: Workbook, parent: XmlElement | undefined): Workbook {
  if (!parent) return book;
  const index = new Map(book.sheets.map(({ name }, i) => [name, i]));
  const tables = new Map<number, PivotTable[]>(), caches: Record<string, PivotCache> = {}, names = new Set<string>();
  let budget = limit('repeated'), serial = 0;
  for (const element of elements(parent, 'table:data-pilot-table')) {
    const place = parseAddress(element.attributes['table:target-range-address']);
    const target = place && parseRange(place.cells.replaceAll('$', '')), sheet = index.get(place?.sheet ?? '');
    if (!target || sheet === undefined) continue;
    const list = tables.get(sheet) ?? [];
    const original = { name: element.attributes['table:name'] || 'Pivot' + (list.length + 1), range: rangeName(target), xml: serialize(element) };
    const source = child(element, 'table:source-cell-range'), address = parseAddress(source?.attributes['table:cell-range-address']);
    const range = address && parseRange(address.cells.replaceAll('$', '')), from = index.get(address?.sheet ?? '');
    let converted: PivotTable | undefined;
    if (range && from !== undefined && !address.lastSheet && !child(source, 'table:filter') && !names.has(original.name.toLowerCase())) {
      const cost = (range.bottom - range.top + 1) * (range.right - range.left + 1);
      const withinBudget = cost <= budget;
      if (withinBudget) budget -= cost;
      if (withinBudget && hasHeaders(book.sheets[from]!.grid, range)) {
        const data = readSource(book, { sheet: from, range });
        const fields: PivotCacheField[] = data.columns.map(({ name, values, dates, number }) => ({
          name, items: coded(values).items, ...(dates && { dates }), ...(number && { number }),
        }));
        const key = 'p' + ++serial;
        converted = tableOf(element, original, book.sheets[sheet]!, target, fields, key);
        if (converted) {
          names.add(original.name.toLowerCase());
          setEntry(caches, key, { source: sourceName(book.sheets[from]!, range), fields });
        }
      }
    }
    list.push(converted ?? original);
    tables.set(sheet, list);
  }
  return {
    ...book, ...(Object.keys(caches).length && { pivotCaches: caches }),
    sheets: book.sheets.map((sheet, i) => tables.has(i) ? { ...sheet, pivots: tables.get(i)! } : sheet),
  };
}

// Excel requires distinct field names. Leave an ambiguous source as ODF
// before building dense columns or generating replacement names for it.
function hasHeaders(grid: Grid, { top, left, right }: CellRange): boolean {
  const seen = new Set<string>();
  for (let column = left; column <= right; column++) {
    const value = plainValue(grid.cell(top, column)?.value);
    if (typeof value !== 'string' || !value.trim() || seen.has(value.toLowerCase())) return false;
    seen.add(value.toLowerCase());
  }
  return true;
}

// An item group is a new field. Its map is indexed by the source field's
// distinct items, whose order need not match the order in the data-pilot XML.
function groupOf(groups: XmlElement, name: string, fields: readonly PivotCacheField[]): PivotCacheField | undefined {
  const of = fields.findIndex((field) => field.name === groups.attributes['table:source-field-name']);
  const base = fields[of]?.items;
  if (!base || fields[of]!.group) return;
  const grouped = new Map<string, number>(), items: string[] = [], names = new Set<string>();
  for (const group of elements(groups, 'table:data-pilot-group')) {
    const caption = group.attributes['table:name'];
    if (!caption || names.has(caption.toLowerCase())) return;
    names.add(caption.toLowerCase());
    for (const member of elements(group, 'table:data-pilot-member')) {
      const key = member.attributes['table:name'];
      if (key === undefined || grouped.has(key)) return;
      grouped.set(key, items.length);
    }
    items.push(caption);
  }
  if (!items.length) return;
  const places = base.map((value) => grouped.get(String(value)) ?? -1);
  if (places.includes(-1)) return;
  return { name, items, group: { of, by: 'items', items: places } };
}

function tableOf(
  element: XmlElement, original: PivotTable, sheet: Sheet, target: CellRange, fields: PivotCacheField[], cache: string,
): PivotTable | undefined {
  if ((element.attributes['table:grand-total'] ?? 'both') !== 'both') return;
  const rowFields: number[] = [], columnFields: number[] = [];
  let data: { field: number; function: PivotFunction } | undefined;
  const byName = new Map(fields.map(({ name }, i) => [name, i]));
  for (const field of elements(element, 'table:data-pilot-field')) {
    const { 'table:source-field-name': name, 'table:orientation': axis, 'table:function': fn } = field.attributes;
    if (boolean(field.attributes['table:is-data-layout-field']) || !axis || axis === 'hidden') continue;
    if (!name || child(field, 'table:data-pilot-field-reference')) return;
    const groups = child(field, 'table:data-pilot-groups');
    if (groups) {
      if (byName.has(name) || rowFields.length + columnFields.length >= 2) return;
      const group = groupOf(groups, name, fields);
      if (!group) return;
      byName.set(name, fields.push(group) - 1);
    }
    const index = byName.get(name);
    if (index === undefined) return;
    if (axis === 'row') rowFields.push(index);
    else if (axis === 'column') columnFields.push(index);
    else if (axis === 'data' && !data && fn && Object.hasOwn(FUNCTION_NAMES, fn)) data = { field: index, function: fn as PivotFunction };
    else return;
  }
  if (!data || rowFields.length !== 1 || columnFields.length > 1 || rowFields[0] === columnFields[0]) return;
  const { left, right, bottom } = target, top = target.top + (boolean(element.attributes['table:show-filter-button']) === false ? 0 : 2);
  const across = columnFields.length > 0, header = across ? 2 : 1;
  const at = (row: number, column: number) => plainValue(sheet.grid.cell(row, column)?.value);
  const name = at(top, across ? left : left + 1), totalCaption = at(bottom, left);
  if (typeof name !== 'string' || !name.trim() || typeof totalCaption !== 'string') return;
  const rows = axisOf(fields[rowFields[0]!]!, bottom - top - header, (i) => at(top + header + i, left));
  const columns = across && axisOf(fields[columnFields[0]!]!, right - left - 1, (i) => at(top + 1, left + 1 + i));
  if (!rows || (across ? !columns : right !== left + 1)) return;
  return {
    ...original, range: rangeName({ ...target, top }), cache, rowFields, columnFields,
    dataFields: [{ ...data, name }], options: { totalCaption },
    fields: { ...rows.settings, ...(columns && columns.settings) },
    body: { top: header, left: 1, rows: rows.lines, columns: columns ? columns.lines : [{}] },
  };
}

// Each source item needs a label, except the empty item of a range extending
// below the data. Mark it hidden if Calc left that item out of the result.
function axisOf(
  { name, items }: PivotCacheField, count: number, label: (i: number) => PivotValue | undefined,
): { settings: Record<string, PivotField>; lines: PivotLine[] } | undefined {
  if (!items || count <= 0 || count > items.length || count < items.length - 1) return;
  const remaining = new Set(items.map(itemKey)), order: PivotValue[] = [];
  if (remaining.size !== items.length) return;
  for (let i = 0; i < count; i++) {
    const value = label(i) ?? null;
    if (remaining.delete(itemKey(value))) order.push(value);
    // A localized caption such as "(empty)" stands for an empty source cell.
    else if (typeof value === 'string' && remaining.delete(itemKey(null))) order.push(null);
    else return;
  }
  if (remaining.size && !remaining.has(itemKey(null))) return;
  return {
    settings: { [name]: { layout: 'tabular', order, ...(remaining.size && { hidden: [null] }) } },
    lines: [...order.map((value) => ({ items: [value] })), { kind: 'grand' }],
  };
}
