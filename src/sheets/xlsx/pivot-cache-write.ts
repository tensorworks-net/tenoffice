// Writes the data of pivot tables: which fields it has, what items they have, and its records. A pivot table that was
// worked out here has no records in the model. They are made from the cells the data is in, if these still fit; otherwise
// the file says that whoever opens it is to work the table out again.
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { attribute, child, elements, isElement, xml, type XmlElement } from '../../core/package/xml.ts';
import type { PivotCache, PivotCacheField, PivotGroup, PivotValue, Workbook } from '../model.ts';
import { builtinCode } from '../number/index.ts';
import { coded, type CodedColumn, readSource, sourcePlace, type PivotColumn, type PivotData } from '../pivots/source.ts';
import { itemKey } from '../pivots/values.ts';
import { scanPrefix } from '../refs.ts';
import { escapeInline, isYes } from './fields.ts';
import { serialText } from './pivot-names.ts';
import { readPivotCache } from './pivots.ts';

export interface WrittenCache {
  readonly definition: XmlElement;
  readonly records?: XmlElement;           // to be written if the model has none
}

// `kept` holds the XML it was read from. Undefined if it is not known where the data is.
export function writePivotCache(
  cache: PivotCache, workbook: Workbook, kept: XmlElement | undefined,
  idOf: (code: string) => number,
): WrittenCache | undefined {
  const root = child(kept, 'x:pivotCacheDefinition'),
    date1904 = workbook.calculation.date1904 === true,
    isKept = root && isAsKept(cache, root, idOf, date1904);
  if (isKept && (cache.records !== undefined || isYes(attribute(root, 'refreshOnLoad')) || attribute(root, 'saveData') === '0'))
    return { definition: withSource(root, cache.source) };
  const source = sourceElement(cache.source);
  if (!cache.fields.length || (!root && !source)) return undefined;
  const place = sourcePlace(workbook, cache.source), data = place && dataFor(cache, readSource(workbook, place));
  const writer = new CacheWriter(cache, data, date1904, idOf), old = [...elements(child(root, 'x:cacheFields'), 'x:cacheField')];
  const isSame = isKept && !data,
    records = data && xml('x:pivotCacheRecords', { count: data.count }, [...writer.records()]);
  const {
    refreshOnLoad: _, saveData: _saved, recordCount: _count,
    ...attributes
  }: Readonly<Record<string, string>> = root?.attributes ?? NEW_CACHE;
  const fields = xml(
    'x:cacheFields',
    { count: cache.fields.length },
    cache.fields.map((field, i) =>
      writer.field(
        i,
        old.find((one) => attribute(one, 'name') === escapeInline(field.name)),
      ),
    ),
  );
  const definition = xml(
    'x:pivotCacheDefinition',
    {
      ...attributes,
      ...(records ? { recordCount: data.count } : { saveData: '0' }),
      refreshOnLoad: records && !needsRefresh(cache, workbook, old) ? undefined : '1',
    },
    child(root, 'x:cacheSource') ?? xml('x:cacheSource', { type: 'worksheet' }, source),
    isSame ? child(root, 'x:cacheFields') : fields,
    writeCalculated(cache),
    [...elements(root)].filter(({ name }) => !WRITTEN.has(name)),
  );
  return { definition: withSource(definition, cache.source), ...(records && { records }) };
}

// A table that was never worked out waits for that, and slicers list the items of a field, in parts that are kept as they were.
function needsRefresh(cache: PivotCache, { sheets, pivotCaches }: Workbook, old: readonly XmlElement[]): boolean {
  const mine = sheets
    .flatMap(({ pivots = [] }) => pivots)
    .filter(({ cache: key = '' }) => entryOf(pivotCaches, key)?.source === cache.source);
  const hasOthers = ({ name, items = [] }: PivotCacheField, i: number): boolean =>
    mine.some(({ fields }) => entryOf(fields, name)?.sliced) && items.length !== [...elements(itemsIn(old[i]))].length;
  return mine.some(({ body }) => !body) || (old.length > 0 && cache.fields.some(hasOthers));
}
const itemsIn = (field: XmlElement | undefined): XmlElement | undefined =>
  child(field, 'x:fieldGroup', 'x:groupItems') ?? child(field, 'x:sharedItems');

const NEW_CACHE = { refreshedVersion: '6', minRefreshableVersion: '3', createdVersion: '6' };
const WRITTEN = new Set(['x:cacheSource', 'x:cacheFields', 'x:calculatedItems']);

// A cache that only says where its data is, as those of other programs and formats may, with the fields that are there.
export function completed(cache: PivotCache, workbook: Workbook): PivotCache {
  if (cache.fields.length) return cache;
  const place = sourcePlace(workbook, cache.source);
  return place
    ? {
        ...cache,
        fields: readSource(workbook, { ...place, range: { ...place.range, bottom: place.range.top } }).columns.map(
          ({ name }) => ({ name }),
        ),
      }
    : cache;
}

// Where the data is: a range, a table, or a name.
function sourceElement(source: string | undefined): XmlElement | undefined {
  if (source === undefined) return undefined;
  const prefix = scanPrefix(source, 0), what = source.slice(prefix?.end ?? 0);
  if (prefix?.sheet.book !== undefined || !what) return undefined;
  return xml('x:worksheetSource', {
    ...(/^\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?$/i.test(what)
      ? { ref: what.replaceAll('$', '') }
      : { name: escapeInline(what) }),
    ...(prefix && { sheet: escapeInline(prefix.sheet.sheet ?? '') }),
  });
}

function withSource(root: XmlElement, source: string | undefined): XmlElement {
  const place = sourceElement(source)?.attributes;
  if (!place) return root;
  return {
    ...root,
    children: root.children.map((node) =>
      !isElement(node) || node.name !== 'x:cacheSource'
        ? node
        : {
            ...node,
            children: node.children.map((inner) =>
              isElement(inner) &&
              inner.name === 'x:worksheetSource' &&
              !inner.attributes['r:id'] &&
              !equal(inner.attributes, place)
                ? xml(inner.name, place)
                : inner,
            ),
          },
    ),
  };
}

function isAsKept(
  { source: _, xml: _xml, records: _records, ...cache }: PivotCache,
  root: XmlElement,
  idOf: (code: string) => number,
  date1904: boolean,
): boolean {
  const ids = new Map(cache.fields.flatMap(({ number }) => (number === undefined ? [] : [[idOf(number), number] as const])));
  const {
    source: _source, xml: _own,
    ...read
  } = readPivotCache(
    root,
    () => '',
    undefined,
    (id) => ids.get(id) ?? builtinCode(id) ?? '?',
    date1904,
  );
  return equal(cache, read);
}

// The records, if all is as when the table was worked out: the same fields, and no items that it does not know.
function dataFor({ fields }: PivotCache, data: PivotData): PivotData | undefined {
  const own = fields.filter((field, i) => isOfData(field, i));
  if (!data.count || own.length !== data.columns.length || own.some(({ name }, i) => name !== data.columns[i]!.name))
    return undefined;
  const fits = own.every(({ items, group }, i) => {
    if (!items || group) return true;
    const known = new Set(items.map(itemKey));
    return data.columns[i]!.values.every((value) => known.has(itemKey(value)));
  });
  return fits ? data : undefined;
}
// Whether the data has a field, and not only the table.
const isOfData = ({ formula, group }: PivotCacheField, i: number): boolean => formula === undefined && (!group || group.of === i);

class CacheWriter {
  readonly #fields: readonly PivotCacheField[];
  readonly #calculated: NonNullable<PivotCache['calculated']>;
  readonly #date1904: boolean;
  readonly #idOf: (code: string) => number;
  readonly #columns = new Map<number, PivotColumn>();
  readonly #coded = new Map<number, CodedColumn>(); // of fields whose records are places in a list of items

  constructor(
    { fields, calculated = [] }: PivotCache,
    data: PivotData | undefined, date1904: boolean,
    idOf: (code: string) => number,
  ) {
    this.#fields = fields;
    this.#calculated = calculated;
    this.#date1904 = date1904;
    this.#idOf = idOf;
    fields
      .filter((field, i) => isOfData(field, i))
      .forEach((field, at) => {
        const i = fields.indexOf(field),
          column = data?.columns[at];
        if (!column) return;
        this.#columns.set(i, column);
        const isGrouped = fields.some(({ group }) => group?.of === i);
        if (field.items || isGrouped) this.#coded.set(i, coded(column.values, field.group ? [] : field.items));
      });
  }

  field(i: number, kept: XmlElement | undefined): XmlElement {
    const { name, items = [], dates = false, number, formula, group } = this.#fields[i]!,
      column = this.#columns.get(i),
      list = this.#coded.get(i)?.items ?? (group ? undefined : items);
    const parent = this.#fields.findIndex((one, other) => one.group?.of === i && other !== i),
      isDates = dates || column?.dates === true;
    const { formula: _, numFmtId: _id, databaseField: _data, ...attributes } = kept?.attributes ?? {};
    const shared = isOfData(this.#fields[i]!, i)
      ? sharedItems(
          list ?? [],
          column?.values ?? list ?? [],
          isDates,
          this.#date1904,
          new Set(this.#calculated.filter((one) => one.field === i).map(({ item }) => itemKey(item))),
        )
      : undefined;
    return xml(
      'x:cacheField',
      {
        ...attributes,
        name: escapeInline(name),
        numFmtId: number === undefined ? 0 : this.#idOf(number),
        formula: formula && escapeInline(formula),
        ...(!isOfData(this.#fields[i]!, i) && { databaseField: '0' }),
      },
      shared,
      (group || parent >= 0) && this.#group(i, group, parent, items),
      elements(kept).filter((one) => one.name === 'x:extLst'),
    );
  }

  #group(i: number, group: PivotGroup | undefined, parent: number, items: readonly PivotValue[]): XmlElement {
    const attributes = { par: parent < 0 || (group && group.of !== i) ? undefined : parent, base: group?.of };
    if (!group) return xml('x:fieldGroup', { par: parent });
    const captions = xml(
      'x:groupItems',
      { count: items.length },
      items.map((item) => itemElement(item, false, false)),
    );
    if (group.by === 'items')
      return xml(
        'x:fieldGroup', attributes,
        xml(
          'x:discretePr',
          { count: group.items.length },
          group.items.map((v) => xml('x:x', { v })),
        ),
        captions,
      );
    const { by, start, end, step, span = [0, 0] } = group,
      isDate = by !== 'numbers';
    const limit = (serial: number): string | number => (isDate ? serialText(serial, this.#date1904) : serial),
      first = limit(start ?? span[0]),
      last = limit(end ?? span[1]);
    return xml(
      'x:fieldGroup', attributes,
      xml('x:rangePr', {
        autoStart: start === undefined ? undefined : '0',
        autoEnd: end === undefined ? undefined : '0',
        groupBy: isDate ? by : undefined,
        ...(isDate ? { startDate: first, endDate: last } : { startNum: first, endNum: last }),
        groupInterval: step,
      }),
      captions,
    );
  }

  *records(): Generator<XmlElement> {
    const columns = [...this.#columns].map(([i, { values, dates = false }]) => ({
      values,
      dates: dates || this.#fields[i]!.dates === true,
      codes: this.#coded.get(i)?.codes,
    }));
    for (let record = 0; record < (columns[0]?.values.length ?? 0); record++) {
      yield xml(
        'x:r', null,
        columns.map(({ values, dates, codes }) =>
          codes ? xml('x:x', { v: codes[record]! }) : itemElement(values[record]!, dates, this.#date1904),
        ),
      );
    }
  }
}

function itemElement(item: PivotValue, isDate: boolean, date1904: boolean): XmlElement {
  if (item === null) return xml('x:m');
  switch (typeof item) {
    case 'number': return isDate ? xml('x:d', { v: serialText(item, date1904) }) : xml('x:n', { v: item });
    case 'boolean': return xml('x:b', { v: item });
    case 'string': return xml('x:s', { v: escapeInline(item) });
    default: return xml('x:e', { v: item.error });
  }
}

// The items, and what kinds there are among the values, which readers go by.
function sharedItems(
  items: readonly PivotValue[], values: readonly PivotValue[], isDates: boolean, date1904: boolean,
  calculated: ReadonlySet<string>,
): XmlElement {
  let least = Infinity,
    most = -Infinity,
    numbers = 0,
    blanks = 0,
    isWhole = true,
    isLong = false;
  for (const value of values) {
    if (value === null) blanks++;
    else if (typeof value === 'number') {
      numbers++;
      if (value < least) least = value;
      if (value > most) most = value;
      if (!Number.isInteger(value)) isWhole = false;
    } else if (typeof value === 'string' && value.length > 255) isLong = true;
  }
  const others = values.length - numbers - blanks,
    hasDates = isDates && numbers > 0,
    hasNumbers = !isDates && numbers > 0;
  return xml(
    'x:sharedItems',
    !values.length
      ? null
      : {
          containsSemiMixedTypes: others || blanks ? undefined : '0',
          containsNonDate: hasDates && !others ? '0' : undefined,
          containsDate: hasDates || undefined,
          containsString: others ? undefined : '0',
          containsBlank: blanks > 0 || undefined,
          containsMixedTypes: (numbers > 0 && others > 0) || undefined,
          containsNumber: hasNumbers || undefined,
          containsInteger: (hasNumbers && isWhole) || undefined,
          ...(hasNumbers && { minValue: least, maxValue: most }),
          ...(hasDates && { minDate: serialText(least, date1904), maxDate: serialText(most, date1904) }),
          count: items.length || undefined, longText: isLong || undefined,
        },
    items.map((item) => {
      const element = itemElement(item, isDates, date1904);
      return calculated.has(itemKey(item)) ? { ...element, attributes: { ...element.attributes, f: '1' } } : element;
    }),
  );
}

function writeCalculated({ fields, calculated = [] }: PivotCache): XmlElement | undefined {
  const items = calculated.map(({ field, item, formula }) =>
    xml(
      'x:calculatedItem',
      { formula: escapeInline(formula) },
      xml(
        'x:pivotArea',
        { cacheIndex: '1', outline: '0', fieldPosition: '0' },
        xml(
          'x:references',
          { count: 1 },
          xml(
            'x:reference',
            { field, count: 1 },
            xml('x:x', { v: Math.max(0, fields[field]?.items?.findIndex((one) => itemKey(one) === itemKey(item)) ?? 0) }),
          ),
        ),
      ),
    ),
  );
  return items.length ? xml('x:calculatedItems', { count: items.length }, items) : undefined;
}
