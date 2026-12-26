// Filters and sorting, of sheets and of tables: x:autoFilter and x:sortState. The icons that came with Excel 2010, and texts
// longer than there were before, stand in elements of their own (x14), beside others for older programs.
import { attribute, child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import { chooseAlternates } from '../../core/package/opc.ts';
import type { AutoFilter, CellFormat, FilterColumn, SortState } from '../model.ts';
import { parseRange } from '../refs.ts';
import { COMPARISONS } from './conditions.ts';
import {
  escapeInline, flag, flagOn, integer, isYes, number, plain, readFields, refs, text, unescape, unless, words, writeFields, type Fields,
} from './fields.ts';

type Of<T extends FilterColumn['type']> = Extract<FilterColumn, { readonly type: T }>;
type FilterDate = NonNullable<Of<'values'>['dates']>[number];
type SortKey = SortState['keys'][number];
export type Differentials = readonly CellFormat[];

const DATE: Fields<FilterDate> = {
  group: ['dateTimeGrouping', plain],
  year: ['year', integer],
  month: ['month', integer],
  day: ['day', integer],
  hour: ['hour', integer],
  minute: ['minute', integer],
  second: ['second', integer],
};
const TOP: Fields<Of<'top'>> = {
  count: ['val', number],
  percent: ['percent', flag],
  limit: ['filterVal', number],
  bottom: ['top', { read: (value) => (isYes(value) ? undefined : true), write: (is) => (is ? '0' : undefined) }],
};
const DYNAMIC: Fields<Of<'dynamic'>> = { kind: ['type', plain], value: ['val', number], max: ['maxVal', number] };
const SORT: Fields<SortState> = { range: ['ref', refs], caseSensitive: ['caseSensitive', flag], byColumn: ['columnSort', flag] };
const KEY: Fields<SortKey> = {
  range: ['ref', refs],
  descending: ['descending', flag],
  by: ['sortBy', unless(words(['value', 'cellColor', 'fontColor', 'icon']), 'value')],
  custom: ['customList', text],
};

const NEWER: ReadonlySet<string> = new Set(['x14']);
const either = (parent: XmlElement, name: string): XmlElement[] =>
  [...elements(parent)].filter((element) => element.name === `x:${name}` || element.name === `x14:${name}`);

export function readFilter(parent: XmlElement | undefined, differentials: Differentials): AutoFilter | undefined {
  const written = child(parent, 'x:autoFilter'), range = attribute(written, 'ref');
  if (!written || !range) return undefined;
  const element = chooseAlternates(written, NEWER);
  const columns = [...elements(element, 'x:filterColumn')].map(
    (column) => [Number(attribute(column, 'colId')), readFilterColumn(column, differentials)] as const,
  );
  const sort = readSort(element, differentials);
  return { range: refs.read(range), ...(columns.length && { columns: Object.fromEntries(columns) }), ...(sort && { sort }) };
}

function readFilterColumn(column: XmlElement, differentials: Differentials): FilterColumn {
  const hidden =
    isYes(attribute(column, 'hiddenButton')) ||
    (attribute(column, 'showButton') !== undefined && !isYes(attribute(column, 'showButton')))
      ? { hiddenButton: true }
      : {};
  const values = child(column, 'x:filters'),
    custom = child(column, 'x:customFilters') ?? child(column, 'x14:customFilters'),
    top = child(column, 'x:top10'),
    dynamic = child(column, 'x:dynamicFilter');
  const color = child(column, 'x:colorFilter'), icon = child(column, 'x:iconFilter') ?? child(column, 'x14:iconFilter');
  if (values) {
    const dates = [...elements(values, 'x:dateGroupItem')].map((item) => ({ group: 'year', year: 0, ...readFields(item, DATE) }));
    const list = either(values, 'filter').map((filter) => unescape(attribute(filter, 'val') ?? ''));
    return {
      ...hidden,
      type: 'values', values: list,
      ...(isYes(attribute(values, 'blank')) && { blanks: true }),
      ...(dates.length && { dates }),
    };
  }
  if (custom) {
    const conditions = either(custom, 'customFilter').map(({ attributes: { operator = 'equal', val = '' } }) => ({
      operator: COMPARISONS.read(operator) ?? 'equal',
      value: unescape(val),
    }));
    return { ...hidden, type: 'custom', ...(isYes(attribute(custom, 'and')) && { and: true }), conditions };
  }
  if (top) return { ...hidden, type: 'top', count: 10, ...readFields(top, TOP) };
  if (dynamic) return { ...hidden, type: 'dynamic', kind: 'null', ...readFields(dynamic, DYNAMIC) };
  if (color) {
    const format = differentials[Number(attribute(color, 'dxfId') ?? -1)],
      cellColor = flagOn.read(attribute(color, 'cellColor') ?? '1');
    return { ...hidden, type: 'color', ...(format && { format }), ...(cellColor === false && { cellColor }) };
  }
  if (icon) {
    const id = number.read(attribute(icon, 'iconId') ?? '');
    return { ...hidden, type: 'icon', set: attribute(icon, 'iconSet') ?? '', ...(id !== undefined && { icon: id }) };
  }
  return { ...hidden, type: 'none' };
}

export function readSort(parent: XmlElement | undefined, differentials: Differentials): SortState | undefined {
  const written = child(parent, 'x:sortState');
  if (!written) return undefined;
  const element = chooseAlternates(written, NEWER);
  return {
    range: '', ...readFields(element, SORT),
    keys: either(element, 'sortCondition').map((key) => {
      const { dxfId, iconSet, iconId } = key.attributes, format = dxfId === undefined ? undefined : differentials[Number(dxfId)];
      return {
        range: '',
        ...readFields(key, KEY),
        ...(format && { format }),
        ...(attribute(key, 'sortBy') === 'icon' && {
          icon: { set: iconSet ?? '3Arrows', ...(iconId !== undefined && { id: Number(iconId) }) },
        }),
      };
    }),
  };
}

// ---- writing ----

type DifferentialOf = (format: CellFormat) => number;

const LONGEST = 255;                       // text in a filter, before Excel 2010
const isNewSet = (set: string | undefined): boolean =>
  set !== undefined && ['3Stars', '3Triangles', '5Boxes', 'NoIcons'].includes(set);
const orOlder = (newer: XmlElement, older?: XmlElement): XmlElement =>
  xml('mc:AlternateContent', null, xml('mc:Choice', { Requires: 'x14' }, newer), xml('mc:Fallback', null, older));

export function writeFilter(filter: AutoFilter | undefined, differential: DifferentialOf): XmlElement | undefined {
  if (!filter) return undefined;
  const columns = Object.entries(filter.columns ?? {}).sort(([a], [b]) => Number(a) - Number(b));
  return xml(
    'x:autoFilter',
    { ref: refs.write(filter.range) },
    columns.map(([colId, column]) =>
      xml('x:filterColumn', { colId, hiddenButton: column.hiddenButton }, writeFilterColumn(column, differential)),
    ),
    writeRowSort(filter.sort, differential),
  );
}

function writeFilterColumn(column: FilterColumn, differential: DifferentialOf): XmlElement | undefined {
  switch (column.type) {
    case 'none':
      return undefined;
    case 'values':
      return xml(
        'x:filters',
        { blank: column.blanks },
        column.values.map((text) => {
          const val = escapeInline(text);
          return text.length > LONGEST ? orOlder(xml('x14:filter', { val })) : xml('x:filter', { val });
        }),
        column.dates?.map((date) => xml('x:dateGroupItem', writeFields(date, DATE))),
      );
    case 'custom': {
      const made = (prefix: 'x' | 'x14'): XmlElement =>
        xml(
          `${prefix}:customFilters`,
          { and: column.and },
          column.conditions.map(({ operator, value }) =>
            xml(`${prefix}:customFilter`, { operator: operator === 'equal' ? undefined : operator, val: escapeInline(value) }),
          ),
        );
      return column.conditions.some(({ value }) => value.length > LONGEST) ? orOlder(made('x14')) : made('x');
    }
    case 'top':
      return xml('x:top10', writeFields(column, TOP));
    case 'dynamic':
      return xml('x:dynamicFilter', writeFields(column, DYNAMIC));
    case 'color':
      return xml('x:colorFilter', {
        dxfId: column.format && differential(column.format),
        cellColor: column.cellColor === false ? false : undefined,
      });
    case 'icon': {
      const made = (prefix: 'x' | 'x14'): XmlElement =>
        xml(`${prefix}:iconFilter`, { iconSet: column.set, iconId: column.icon ?? (prefix === 'x14' ? 0 : undefined) });
      return isNewSet(column.set) ? orOlder(made('x14')) : made('x');
    }
  }
}

// Of filters and tables, which Excel does not open if they say that they sort columns.
export const writeRowSort = (sort: SortState | undefined, differential: DifferentialOf): XmlElement | undefined =>
  (sort?.byColumn ? undefined : writeSort(sort, differential));

// Excel does not open a file that is sorted by what is not in the range, or by the same twice.
function possibleKeys({ range, byColumn, keys }: SortState): SortState['keys'] {
  const area = parseRange(range), asked = new Set<string>();
  return keys.filter(({ descending: _, ...key }) => {
    const by = parseRange(key.range), what = JSON.stringify([key.range, key.by ?? 'value', key.format, key.icon]);
    if (area && by && (byColumn ? by.top < area.top || by.bottom > area.bottom : by.left < area.left || by.right > area.right)) return false;
    return !asked.has(what) && asked.add(what);
  });
}

export function writeSort(sort: SortState | undefined, differential: DifferentialOf): XmlElement | undefined {
  return sort && xml('x:sortState', writeFields(sort, SORT), possibleKeys(sort).map((key) => {
    const attributes = {
      ...writeFields(key, KEY),
      dxfId: key.format && differential(key.format),
      iconSet: key.icon?.set,
      iconId: key.icon?.id,
    };
    return isNewSet(key.icon?.set)
      ? orOlder(xml('x14:sortCondition', attributes), xml('x:sortCondition', { ...attributes, iconSet: '3Arrows' }))
      : xml('x:sortCondition', attributes);
  }));
}
