// Filters and sorting, of sheets and of tables: x:autoFilter and x:sortState.
import { attribute, child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import type { AutoFilter, CellFormat, FilterColumn, SortState } from '../model.ts';
import { COMPARISONS } from './conditions.ts';
import { escape, escapeInline, flag, flagOn, integer, isYes, number, plain, readFields, text, unescape, unless, words, writeFields, type Fields } from './fields.ts';

type Of<T extends FilterColumn['type']> = Extract<FilterColumn, { readonly type: T }>;
type FilterDate = NonNullable<Of<'values'>['dates']>[number];
type SortKey = SortState['keys'][number];
export type Differentials = readonly CellFormat[];


const DATE: Fields<FilterDate> = {
  group: ['dateTimeGrouping', plain], year: ['year', integer], month: ['month', integer], day: ['day', integer], hour: ['hour', integer], minute: ['minute', integer], second: ['second', integer],
};
const TOP: Fields<Of<'top'>> = { count: ['val', number], percent: ['percent', flag], limit: ['filterVal', number], bottom: ['top', { read: (value) => (isYes(value) ? undefined : true), write: (is) => (is ? '0' : undefined) }] };
const DYNAMIC: Fields<Of<'dynamic'>> = { kind: ['type', plain], value: ['val', number], max: ['maxVal', number] };
const SORT: Fields<SortState> = { range: ['ref', plain], caseSensitive: ['caseSensitive', flag], byColumn: ['columnSort', flag] };
const KEY: Fields<SortKey> = { range: ['ref', plain], descending: ['descending', flag], by: ['sortBy', unless(words(['value', 'cellColor', 'fontColor', 'icon']), 'value')], custom: ['customList', text] };

export function readFilter(parent: XmlElement | undefined, differentials: Differentials): AutoFilter | undefined {
  const element = child(parent, 'x:autoFilter'), range = attribute(element, 'ref');
  if (!element || !range) return undefined;
  const columns = [...elements(element, 'x:filterColumn')].map((column) => [Number(attribute(column, 'colId')), readFilterColumn(column, differentials)] as const);
  const sort = readSort(element, differentials);
  return { range, ...(columns.length && { columns: Object.fromEntries(columns) }), ...(sort && { sort }) };
}

function readFilterColumn(column: XmlElement, differentials: Differentials): FilterColumn {
  const hidden = isYes(attribute(column, 'hiddenButton')) || (attribute(column, 'showButton') !== undefined && !isYes(attribute(column, 'showButton'))) ? { hiddenButton: true } : {};
  const values = child(column, 'x:filters'), custom = child(column, 'x:customFilters'), top = child(column, 'x:top10'), dynamic = child(column, 'x:dynamicFilter');
  const color = child(column, 'x:colorFilter'), icon = child(column, 'x:iconFilter');
  if (values) {
    const dates = [...elements(values, 'x:dateGroupItem')].map((item) => ({ group: 'year', year: 0, ...readFields(item, DATE) }));
    const list = [...elements(values, 'x:filter')].map((filter) => unescape(attribute(filter, 'val') ?? ''));
    return { ...hidden, type: 'values', values: list, ...(isYes(attribute(values, 'blank')) && { blanks: true }), ...(dates.length && { dates }) };
  }
  if (custom) {
    const conditions = [...elements(custom, 'x:customFilter')].map(({ attributes: { operator = 'equal', val = '' } }) => ({ operator: COMPARISONS.read(operator) ?? 'equal', value: unescape(val) }));
    return { ...hidden, type: 'custom', ...(isYes(attribute(custom, 'and')) && { and: true }), conditions };
  }
  if (top) return { ...hidden, type: 'top', count: 10, ...readFields(top, TOP) };
  if (dynamic) return { ...hidden, type: 'dynamic', kind: 'null', ...readFields(dynamic, DYNAMIC) };
  if (color) {
    const format = differentials[Number(attribute(color, 'dxfId') ?? -1)], cellColor = flagOn.read(attribute(color, 'cellColor') ?? '1');
    return { ...hidden, type: 'color', ...(format && { format }), ...(cellColor === false && { cellColor }) };
  }
  if (icon) {
    const id = number.read(attribute(icon, 'iconId') ?? '');
    return { ...hidden, type: 'icon', set: attribute(icon, 'iconSet') ?? '', ...(id !== undefined && { icon: id }) };
  }
  return { ...hidden, type: 'none' };
}

export function readSort(parent: XmlElement | undefined, differentials: Differentials): SortState | undefined {
  const element = child(parent, 'x:sortState');
  if (!element) return undefined;
  return {
    range: '', ...readFields(element, SORT),
    keys: [...elements(element, 'x:sortCondition')].map((key) => {
      const { dxfId, iconSet, iconId } = key.attributes, format = dxfId === undefined ? undefined : differentials[Number(dxfId)];
      return { range: '', ...readFields(key, KEY), ...(format && { format }), ...(attribute(key, 'sortBy') === 'icon' && { icon: { set: iconSet ?? '3Arrows', ...(iconId !== undefined && { id: Number(iconId) }) } }) };
    }),
  };
}

// ---- writing ----

type DifferentialOf = (format: CellFormat) => number;

export function writeFilter(filter: AutoFilter | undefined, differential: DifferentialOf): XmlElement | undefined {
  if (!filter) return undefined;
  const columns = Object.entries(filter.columns ?? {}).sort(([a], [b]) => Number(a) - Number(b));
  return xml('x:autoFilter', { ref: filter.range }, columns.map(([colId, column]) => xml('x:filterColumn', { colId, hiddenButton: column.hiddenButton }, writeFilterColumn(column, differential))), writeSort(filter.sort, differential));
}

function writeFilterColumn(column: FilterColumn, differential: DifferentialOf): XmlElement | undefined {
  switch (column.type) {
    case 'none': return undefined;
    case 'values': return xml('x:filters', { blank: column.blanks }, column.values.map((val) => xml('x:filter', { val: escapeInline(val) })), column.dates?.map((date) => xml('x:dateGroupItem', writeFields(date, DATE))));
    case 'custom': return xml('x:customFilters', { and: column.and }, column.conditions.map(({ operator, value }) => xml('x:customFilter', { operator: operator === 'equal' ? undefined : operator, val: escapeInline(value) })));
    case 'top': return xml('x:top10', writeFields(column, TOP));
    case 'dynamic': return xml('x:dynamicFilter', writeFields(column, DYNAMIC));
    case 'color': return xml('x:colorFilter', { dxfId: column.format && differential(column.format), cellColor: column.cellColor === false ? false : undefined });
    case 'icon': return xml('x:iconFilter', { iconSet: column.set, iconId: column.icon });
  }
}

export const writeSort = (sort: SortState | undefined, differential: DifferentialOf): XmlElement | undefined =>
  sort && xml('x:sortState', writeFields(sort, SORT), sort.keys.map((key) => xml('x:sortCondition', { ...writeFields(key, KEY), dxfId: key.format && differential(key.format), iconSet: key.icon?.set, iconId: key.icon?.id })));
