// Reads pivot tables and the data they are of. In the file items are numbers, which say their place in a list of the field,
// and that has the places of the values in the list of the cache; in the model they are the values themselves.
import { entryOf } from '../../core/entries.ts';
import { attribute, child, elements, type XmlElement } from '../../core/package/xml.ts';
import type {
  ErrorCode, PivotBody, PivotCache, PivotCacheField, PivotDataField, PivotField, PivotFilter, PivotGroup, PivotLine, PivotOptions,
  PivotShare, PivotTable, PivotValue,
} from '../model.ts';
import { compareItems, VALUES } from '../pivots/values.ts';
import type { RecordsReader } from '../pivots/source.ts';
import { prefixName } from '../refs.ts';
import { type Codec, flag, flagOn, isYes, number, readFields, refs, text, unescape, unless, type Fields } from './fields.ts';
import { FUNCTION_OF, serialOf, SUBTOTALS } from './pivot-names.ts';

export const STYLE: Fields<NonNullable<PivotTable['style']>> = {
  name: ['name', text],
  rowHeaders: ['showRowHeaders', flag],
  columnHeaders: ['showColHeaders', flag],
  rowStripes: ['showRowStripes', flag],
  columnStripes: ['showColStripes', flag],
};
const onlyOff = flagOn as Codec<false>; // the model says it only if it is off
export const OPTIONS: Fields<PivotOptions> = {
  totalRow: ['rowGrandTotals', onlyOff],
  totalColumn: ['colGrandTotals', onlyOff],
  dataCaption: ['dataCaption', unless(text, 'Values')],
  rowCaption: ['rowHeaderCaption', text],
  columnCaption: ['colHeaderCaption', text],
  totalCaption: ['grandTotalCaption', text],
  empty: ['missingCaption', text],
  error: ['errorCaption', text],
  classic: ['gridDropZones', flag],
  merged: ['mergeItem', flag],
  headers: ['showHeaders', onlyOff],
  pageWrap: ['pageWrap', unless(number, 0)],
  pagesAcross: ['pageOverThenDown', flag],
  hiddenCount: ['subtotalHiddenItems', flag],
  listOrder: ['customListSort', onlyOff],
  fitsColumns: ['useAutoFormatting', flag],
};
export const FIELD: Fields<PivotField> = {
  caption: ['name', text],
  sort: [
    'sortType',
    { read: (value) => (value === 'ascending' || value === 'descending' ? value : undefined), write: (value) => value },
  ],
  hidesNew: ['hideNewItems', flag],
  subtotalCaption: ['subtotalCaption', text],
  blankLine: ['insertBlankRow', flag],
};
export const NEXT = 1_048_829, PREVIOUS = 1_048_828; // items that shares are of

// Without the format that says nothing.
const ownCode = (id: string | undefined, codeOf: (id: number) => string | undefined): string | undefined => {
  const code = id === undefined ? undefined : codeOf(Number(id));
  return code !== undefined && /^general$/i.test(code) ? undefined : code;
};

// ---- tables ----

// `keep` turns the element into text, with what it refers to; `code` is that of a number format; `fields` are the cache's.
export function readPivotTable(
  root: XmlElement, cache: string | undefined,
  keep: (element: XmlElement) => string,
  code: (id: number) => string | undefined,
  fields: readonly PivotCacheField[],
): PivotTable {
  const known = [...elements(child(root, 'x:pivotFields'), 'x:pivotField')].map(
    (element, i) => new FieldReader(element, fields[i], code),
  );
  const places = (list: string, name: string, key: string): number[] =>
    [...elements(child(root, list), name)].map((field) => Number(attribute(field, key) ?? 0));
  const rowFields = places('x:rowFields', 'x:field', 'x'),
    columnFields = places('x:colFields', 'x:field', 'x'),
    pageFields = places('x:pageFields', 'x:pageField', 'fld');
  const dataFields = [...elements(child(root, 'x:dataFields'), 'x:dataField')].map((field) => readDataField(field, known, code));
  const filters = [...elements(child(root, 'x:filters'), 'x:filter')],
    style = child(root, 'x:pivotTableStyleInfo');
  for (const page of elements(child(root, 'x:pageFields'), 'x:pageField'))
    known[Number(attribute(page, 'fld'))]?.select(attribute(page, 'item'));
  for (const filter of filters) known[Number(attribute(filter, 'fld'))]?.filter(filter);

  const shown: Record<string, PivotField> = {};
  known.forEach((reader, i) => {
    const name = fields[i]?.name,
      field = reader.read();
    if (name !== undefined && Object.keys(field).length)
      Object.defineProperty(shown, name, { value: field, enumerable: true, configurable: true, writable: true });
  });
  const options = readOptions(root),
    body = readBody(root, known, rowFields, columnFields, dataFields.length > 1);
  return {
    name: unescape(attribute(root, 'name') ?? ''),
    range: attribute(child(root, 'x:location'), 'ref') ?? 'A1',
    ...(cache !== undefined && { cache }),
    ...(rowFields.length && { rowFields }),
    ...(columnFields.length && { columnFields }),
    ...(pageFields.length && { pageFields }),
    ...(dataFields.length && { dataFields }),
    ...(Object.keys(shown).length && { fields: shown }),
    ...(Object.keys(options).length && { options }),
    ...(body && { body }),
    ...(style && { style: readFields(style, STYLE) }),
    xml: keep(root),
  };
}

// Slicers filter fields that need not be in the table.
export const withSliced = (pivot: PivotTable, names: readonly string[] | undefined): PivotTable =>
  names?.length
    ? {
        ...pivot,
        fields: {
          ...pivot.fields,
          ...Object.fromEntries(names.map((name) => [name, { ...entryOf(pivot.fields, name), sliced: true }])),
        },
      }
    : pivot;

function readOptions(root: XmlElement): PivotOptions {
  const { outlineData, compactData = '1', indent, showMissing = '1' } = root.attributes,
    { empty, ...options } = readFields(root, OPTIONS) as PivotOptions;
  const dataLayout = !isYes(outlineData) ? 'tabular' : isYes(compactData) ? undefined : 'outline', step = Number(indent ?? 1);
  const extension = [...elements(child(root, 'x:extLst'), 'x:ext')]
    .map((one) => child(one, 'x14:pivotTableDefinition'))
    .find(Boolean);
  return {
    ...options,
    ...(!isYes(attribute(extension, 'hideValuesRow')) && { valuesRow: true }),
    ...(empty !== undefined && isYes(showMissing) && { empty }),
    ...(dataLayout && { dataLayout }),
    ...(Number.isInteger(step) && step > 1 && { indent: step }), // 0 is what Excel writes for the usual one
  };
}

// What is in a file as numbers: `items` are those of the field in the order they are shown.
class FieldReader {
  readonly #element: XmlElement;
  readonly #cache: PivotCacheField | undefined;
  readonly #code: (id: number) => string | undefined;
  readonly #items: readonly (PivotValue | undefined)[];
  #selected: PivotValue | undefined;
  readonly #filters: PivotFilter[] = [];

  constructor(element: XmlElement, cache: PivotCacheField | undefined, code: (id: number) => string | undefined) {
    this.#element = element;
    this.#cache = cache;
    this.#code = code;
    this.#items = [...elements(child(element, 'x:items'), 'x:item')].map(({ attributes: { x } }) =>
      x === undefined ? undefined : cache?.items?.[Number(x)],
    );
  }

  item(place: string | number | undefined): PivotValue | undefined { return this.#items[Number(place ?? 0)]; }
  select(place: string | undefined): void { if (place !== undefined) this.#selected = this.item(place); }
  filter(element: XmlElement): void { this.#filters.push(readFilter(element)); }

  read(): PivotField {
    const element = this.#element,
      { attributes } = element,
      { outline = '1', compact = '1', subtotalTop = '1', showAll = '1', numFmtId } = attributes;
    const layout = !isYes(outline) ? 'tabular' : isYes(compact) ? undefined : 'outline', code = ownCode(numFmtId, this.#code);
    const own = SUBTOTALS.filter(({ attribute: name }) => isYes(entryOf(attributes, name))).map(({ summary }) => summary),
      hasUsual = isYes(attributes['defaultSubtotal'] ?? '1');
    const sortBy = attribute(child(element, 'x:autoSortScope', 'x:pivotArea', 'x:references', 'x:reference', 'x:x'), 'v'),
      filters = [...this.#filters, ...firstOnes(attributes)];
    const extension = [...elements(child(element, 'x:extLst'), 'x:ext')].map((one) => child(one, 'x14:pivotField')).find(Boolean);
    return {
      ...readFields(element, FIELD),
      ...this.#readItems(),
      ...(sortBy !== undefined && { sortBy: Number(sortBy) }),
      ...(this.#selected !== undefined && { selected: this.#selected }),
      ...(layout && { layout }),
      ...(own.length ? { subtotals: own } : !hasUsual && { subtotals: [] }),
      ...(!isYes(subtotalTop) && { totalsBelow: true }),
      ...(isYes(showAll) && { showEmpty: true }),
      ...(isYes(attribute(extension, 'fillDownLabels')) && { repeat: true }),
      ...(code && { number: code }),
      ...(filters.length && { filters }),
    };
  }

  #readItems(): Partial<PivotField> {
    const order: PivotValue[] = [],
      hidden: PivotValue[] = [],
      collapsed: PivotValue[] = [],
      captions: [PivotValue, string][] = [];
    [...elements(child(this.#element, 'x:items'), 'x:item')].forEach(({ attributes: { h, sd = '1', n } }, i) => {
      const value = this.#items[i];
      if (value === undefined) return;
      order.push(value);
      if (isYes(h)) hidden.push(value);
      if (!isYes(sd)) collapsed.push(value);
      if (n !== undefined) captions.push([value, unescape(n)]);
    });
    const { group, items = [] } = this.#cache ?? {}, places = new Map(items.map((value, i) => [value, i]));
    const compare =
      group && group.by !== 'items' ? (a: PivotValue, b: PivotValue) => places.get(a)! - places.get(b)! : compareItems;
    const isSorted = (way: number): boolean =>
      order.every((value, i) => i === 0 || compare(order[i - 1]!, value) * (value === null ? 1 : way) <= 0);
    const isUsual =
      isSorted(1) ||
      (attribute(this.#element, 'sortType') === 'descending' && !child(this.#element, 'x:autoSortScope') && isSorted(-1));
    return {
      ...(!isUsual && { order }),
      ...(hidden.length && { hidden }),
      ...(collapsed.length && { collapsed }),
      ...(captions.length && { captions }),
    };
  }
}

// The first so many, as Excel had it before 2007.
const firstOnes = ({
  autoShow,
  topAutoShow = '1',
  itemPageCount = '10',
  rankBy,
}: Readonly<Record<string, string>>): PivotFilter[] =>
  isYes(autoShow)
    ? [
        {
          type: 'count',
          values: [Number(itemPageCount)],
          ...(rankBy !== undefined && { data: Number(rankBy) }),
          ...(!isYes(topAutoShow) && { bottom: true }),
        },
      ]
    : [];

function readFilter(element: XmlElement): PivotFilter {
  const { type = 'unknown', stringValue1, stringValue2, iMeasureFld } = element.attributes,
    column = child(element, 'x:autoFilter', 'x:filterColumn');
  const first = child(column, 'x:top10'),
    tests = [...elements(child(column, 'x:customFilters'), 'x:customFilter')].map((test) => attribute(test, 'val') ?? '');
  const values = first
    ? [Number(attribute(first, 'val') ?? 0)]
    : stringValue1 !== undefined
      ? [stringValue1, ...(stringValue2 === undefined ? [] : [stringValue2])].map(unescape)
      : tests.map((value) => (type.startsWith('caption') ? unescape(value) : Number(value)));
  return {
    type,
    ...(values.length && { values: type.startsWith('value') ? values.map(Number) : values }),
    ...(iMeasureFld !== undefined && { data: Number(iMeasureFld) }),
    ...(first && !isYes(attribute(first, 'top') ?? '1') && { bottom: true }),
  };
}

function readDataField(
  { name: _, attributes, children }: XmlElement,
  fields: readonly FieldReader[],
  code: (id: number) => string | undefined,
): PivotDataField {
  const { name, fld = '0', subtotal, numFmtId, showDataAs, baseField, baseItem } = attributes,
    format = numFmtId === undefined ? undefined : code(Number(numFmtId));
  const later = children
    .flatMap((node) =>
      typeof node === 'object' && 'name' in node
        ? [...elements(node, 'x:ext')].map((one) => attribute(child(one, 'x14:dataField'), 'pivotShowAs'))
        : [],
    )
    .find(Boolean);
  const as = later ?? showDataAs,
    field = Number(baseField),
    item = Number(baseItem);
  const share =
    as === undefined || as === 'normal'
      ? undefined
      : {
          as: as as PivotShare['as'],
          ...(NEEDS_FIELD.has(as) && field >= 0 && { field }),
          ...(NEEDS_ITEM.has(as) && {
            item:
              item === NEXT
                ? { step: 1 as const }
                : item === PREVIOUS
                  ? { step: -1 as const }
                  : (fields[field]?.item(item) ?? null),
          }),
        };
  return {
    ...(name !== undefined && { name: unescape(name) }),
    field: Number(fld),
    ...(subtotal && subtotal !== 'sum' && { function: subtotal }),
    ...(format && { number: format }),
    ...(share && { showAs: share }),
  };
}
export const NEEDS_ITEM: ReadonlySet<string> = new Set(['difference', 'percent', 'percentDiff']);
export const NEEDS_FIELD: ReadonlySet<string> = new Set([
  ...NEEDS_ITEM,
  'runTotal', 'percentOfParent', 'percentOfRunningTotal', 'rankAscending', 'rankDescending',
]);

// ---- lines ----

function readBody(
  root: XmlElement, fields: readonly FieldReader[], rows: readonly number[], columns: readonly number[], hasSeveral: boolean,
): PivotBody | undefined {
  const place = child(root, 'x:location'),
    down = child(root, 'x:rowItems'),
    across = child(root, 'x:colItems');
  if (!place || (!down && !across)) return undefined;
  const { firstDataRow = '1', firstDataCol = '1', rowPageCount = '0', colPageCount = '0' } = place.attributes,
    pages = { rows: Number(rowPageCount), columns: Number(colPageCount) };
  return {
    top: Number(firstDataRow),
    left: Number(firstDataCol),
    rows: readLines(down, fields, rows, hasSeveral),
    columns: readLines(across, fields, columns, hasSeveral),
    ...(pages.rows > 0 && { pages }),
  };
}

// Each line says how many of its items are those of the line before.
function readLines(
  list: XmlElement | undefined, readers: readonly FieldReader[], fields: readonly number[], hasSeveral: boolean,
): PivotLine[] {
  const names = hasSeveral ? fields.indexOf(VALUES) : -1;
  let path: number[] = [],
    grands = 0; // which of the totals it is, not all files say
  return [...elements(list, 'x:i')].map((line): PivotLine => {
    const { t = 'data', r = '0', i = '0' } = line.attributes,
      data = names >= 0 && { data: Number(i) };
    if (t === 'blank') return { kind: t };
    if (t === 'grand') return { kind: t, ...(data && { data: Number(i) || grands++ }) };
    path = [...path.slice(0, Number(r)), ...[...elements(line, 'x:x')].map((item) => Number(attribute(item, 'v') ?? 0))];
    const items = path
      .slice(0, fields.length)
      .flatMap((place, level) => (fields[level] === VALUES ? [] : [readers[fields[level]!]?.item(place) ?? null]));
    const summary = t === 'data' ? undefined : FUNCTION_OF.get(t);
    return {
      ...(fields.length && items.length && { items }),
      ...(t !== 'data' && { kind: 'subtotal' }),
      ...((names < path.length || t !== 'data') && data),
      ...(summary && { function: summary }),
    };
  });
}

// ---- caches ----

const without = (attributes: Readonly<Record<string, string>>, names: readonly string[]): Record<string, string> =>
  Object.fromEntries(Object.entries(attributes).filter(([name]) => !names.includes(name)));

// Without the reference to its records, which the model has beside it.
const withoutRecords = (root: XmlElement): XmlElement => ({ ...root, attributes: without(root.attributes, ['r:id']) });

export function readPivotCache(
  root: XmlElement,
  keep: (element: XmlElement) => string,
  records: string | undefined,
  code: (id: number) => string | undefined,
  date1904 = false,
): PivotCache {
  const source = child(root, 'x:cacheSource', 'x:worksheetSource'),
    { name, ref, sheet, 'r:id': book } = source?.attributes ?? {};
  const place =
    book !== undefined || (name === undefined && ref === undefined)
      ? undefined
      : (sheet === undefined ? '' : prefixName({ sheet: unescape(sheet) })) + (ref === undefined ? unescape(name!) : refs.read(ref));
  const fields = [...elements(child(root, 'x:cacheFields'), 'x:cacheField')].map((field, i) =>
    readCacheField(field, i, code, date1904),
  );
  const calculated = [...elements(child(root, 'x:calculatedItems'), 'x:calculatedItem')].flatMap((element) => {
    const place = child(element, 'x:pivotArea', 'x:references', 'x:reference'),
      field = Number(attribute(place, 'field') ?? -1),
      item = fields[field]?.items?.[Number(attribute(child(place, 'x:x'), 'v'))];
    return item === undefined ? [] : [{ field, item, formula: unescape(attribute(element, 'formula') ?? '') }];
  });
  return {
    ...(place !== undefined && { source: place }),
    fields,
    ...(calculated.length && { calculated }),
    xml: keep(withoutRecords(root)),
    ...(records !== undefined && { records }),
  };
}

function readCacheField(
  element: XmlElement, index: number,
  code: (id: number) => string | undefined,
  date1904: boolean,
): PivotCacheField {
  const { name = '', numFmtId, formula } = element.attributes,
    groups = child(element, 'x:fieldGroup'),
    group = groups && readGroup(groups, index, date1904);
  const list = (group && child(groups, 'x:groupItems')) || child(element, 'x:sharedItems'),
    items = [...elements(list)].flatMap((item) => readItem(item, date1904));
  const format = ownCode(numFmtId, code);
  return {
    name: unescape(name),
    ...(items.length && { items }),
    ...(items.length > 0 && child(list, 'x:d') && { dates: true }),
    ...(format && { number: format }),
    ...(formula !== undefined && { formula: unescape(formula) }),
    ...(group && { group }),
  };
}

function readGroup(element: XmlElement, index: number, date1904: boolean): PivotGroup | undefined {
  const of = Number(attribute(element, 'base') ?? index),
    range = child(element, 'x:rangePr'),
    items = child(element, 'x:discretePr');
  if (!range)
    return items && { of, by: 'items', items: [...elements(items, 'x:x')].map((item) => Number(attribute(item, 'v') ?? 0)) };
  const {
    groupBy = 'range',
    autoStart = '1',
    autoEnd = '1',
    startNum, endNum, startDate, endDate,
    groupInterval = '1',
  } = range.attributes;
  const start = startNum === undefined ? serialOf(startDate, date1904) : Number(startNum),
    end = endNum === undefined ? serialOf(endDate, date1904) : Number(endNum);
  return {
    of,
    by: groupBy === 'range' ? 'numbers' : (groupBy as Exclude<PivotGroup['by'], 'items'>),
    ...(!isYes(autoStart) && start !== undefined && { start }),
    ...(!isYes(autoEnd) && end !== undefined && { end }),
    ...(Number(groupInterval) !== 1 && { step: Number(groupInterval) }),
    ...(start !== undefined && end !== undefined && { span: [start, end] as const }),
  };
}

function readItem({ name, attributes: { v = '' } }: XmlElement, date1904: boolean): PivotValue[] {
  switch (name) {
    case 'x:m': return [null];
    case 'x:n': return [Number(v)];
    case 'x:b': return [isYes(v)];
    case 'x:e': return [{ error: v as ErrorCode }];
    case 'x:s': return [unescape(v)];
    case 'x:d': return [serialOf(v, date1904) ?? v];
    default: return [];
  }
}

// What it takes to read the records of a cache whose definition is given.
export const recordsReader = (root: XmlElement, date1904 = false): RecordsReader => ({
  shared: [...elements(child(root, 'x:cacheFields'), 'x:cacheField')].map((field) =>
    [...elements(child(field, 'x:sharedItems'))].flatMap((item) => readItem(item, date1904)),
  ),
  value: (name, v) => readItem({ name, attributes: { v }, children: [] }, date1904)[0] ?? null,
});
