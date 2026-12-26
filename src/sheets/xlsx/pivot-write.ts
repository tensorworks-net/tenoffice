// Writes pivot tables. What nobody changed is written as it was read. For all else there is the model, and of the XML that
// was read what the model does not know: attributes, formats of single items, extensions.
import { equal } from '../../core/equal.ts';
import { attribute, child, elements, isElement, xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import type { PivotBody, PivotCache, PivotDataField, PivotFilter, PivotLine, PivotTable } from '../model.ts';
import { builtinCode } from '../number/index.ts';
import { dataNames, settingsOf } from '../pivots/fields.ts';
import { orderOf } from '../pivots/items.ts';
import { shapeOf } from '../pivots/cells.ts';
import { itemKey, VALUES } from '../pivots/values.ts';
import { attributesOf, escapeInline, readFields, writeFields } from './fields.ts';
import { ITEM_OF, SUBTOTALS } from './pivot-names.ts';
import { FIELD, NEEDS_FIELD, NEEDS_ITEM, NEXT, OPTIONS, PREVIOUS, readPivotTable, STYLE } from './pivots.ts';

export interface PivotPlace {
  readonly cacheId: number;
  readonly kept?: XmlElement | undefined;  // the XML it was read from
  readonly idOf: (code: string) => number; // of number formats
}

export function writePivotTable(pivot: PivotTable, cache: PivotCache, { cacheId, kept: keptXml, idOf }: PivotPlace): XmlElement {
  const root = child(keptXml, 'x:pivotTableDefinition'), whole = root && isAsKept(pivot, root, cache, idOf) ? root : undefined;
  const written = whole ?? new TableWriter(pivot, cache, root, idOf).write();
  return {
    ...written, attributes: { ...written.attributes, name: escapeInline(pivot.name), cacheId: String(cacheId) },
    children: written.children.flatMap((node): readonly XmlNode[] => {
      if (!isElement(node)) return [node];
      if (node.name === 'x:location') return [{ ...node, attributes: { ...node.attributes, ref: pivot.range } }];
      return node.name === 'x:pivotTableStyleInfo' ? writeStyle(pivot, node) : [node];
    }),
  };
}

const SHOWN = { showRowHeaders: '0', showColHeaders: '0', showRowStripes: '0', showColStripes: '0' };
function writeStyle({ style }: PivotTable, kept: XmlElement): XmlElement[] {
  if (!style) return [];
  return [
    equal(style, readFields(kept, STYLE))
      ? kept
      : xml(kept.name, { showLastColumn: attribute(kept, 'showLastColumn') ?? '1', ...SHOWN, ...writeFields(style, STYLE) }),
  ];
}

// Whether the XML says the same as the model, but for what is put into it anyway.
function isAsKept(pivot: PivotTable, root: XmlElement, cache: PivotCache, idOf: (code: string) => number): boolean {
  const codes = [...Object.values(pivot.fields ?? {}), ...(pivot.dataFields ?? [])].flatMap(({ number }) => number ?? []),
    ids = new Map(codes.map((code) => [idOf(code), code]));
  const read = readPivotTable(root, pivot.cache, () => '', (id) => ids.get(id) ?? builtinCode(id) ?? '?', cache.fields);
  return equal(comparable(pivot), comparable(read));
}
function comparable({ name: _, range: _range, style: _style, xml: _xml, fields = {}, ...rest }: PivotTable): object {
  // That a slicer filters a field is said by the slicer.
  const own = Object.entries(fields)
    .map(([name, { sliced: _sliced, ...field }]) => [name, field] as const)
    .filter(([, field]) => Object.keys(field).length);
  return { ...rest, fields: Object.fromEntries(own) };
}

// ---- from the model ----

const KNOWN_ATTRIBUTES = new Set([
  ...attributesOf(OPTIONS),
  'indent', 'outline', 'outlineData', 'compact', 'compactData', 'showMissing', 'dataOnRows', 'dataPosition',
]);
const FIELD_ATTRIBUTES = new Set([
  ...attributesOf(FIELD),
  ...SUBTOTALS.map(({ attribute: name }) => name),
  'axis', 'dataField', 'defaultSubtotal', 'outline', 'compact', 'subtotalTop', 'showAll', 'numFmtId', 'autoShow', 'topAutoShow',
  'itemPageCount', 'rankBy',
]);
const NEW_TABLE = {
  applyNumberFormats: '0', applyBorderFormats: '0', applyFontFormats: '0', applyPatternFormats: '0', applyAlignmentFormats: '0',
  applyWidthHeightFormats: '1', updatedVersion: '6', minRefreshableVersion: '3', itemPrintTitles: '1', createdVersion: '6',
  multipleFieldFilters: '0',
};
const EXTENSIONS = {
  table: ['{962EF5D1-5CA2-4c93-8EF4-DBF5C05439D2}', 'x14:pivotTableDefinition'],
  field: ['{2946ED86-A175-432a-8AC1-64E0C546D7DE}', 'x14:pivotField'],
  data: ['{E15A36E0-9728-4e99-A89B-3F7291B0FE68}', 'x14:dataField'],
} as const;
const MODERN = new Set([
  'percentOfParent', 'percentOfParentRow', 'percentOfParentCol', 'percentOfRunningTotal', 'rankAscending', 'rankDescending',
]);
const DATA_FIELD = 4_294_967_294;          // stands for the names of the data in the areas of formats

const without = (attributes: Readonly<Record<string, string>> | undefined, names: ReadonlySet<string>): Record<string, string> =>
  Object.fromEntries(Object.entries(attributes ?? {}).filter(([name]) => !names.has(name)));
const list = (name: string, items: readonly XmlElement[]): XmlElement | undefined =>
  items.length ? xml(name, { count: items.length }, items) : undefined;

// The list of extensions with one attribute of one of them set, or away.
function withExtension(
  kept: XmlElement | undefined,
  [uri, name]: readonly [string, string],
  key: string, value: string | undefined,
): XmlElement | undefined {
  const all = [...elements(child(kept, 'x:extLst'), 'x:ext')],
    own = all.find((one) => child(one, name)),
    element = child(own, name);
  const changed = { ...without(element?.attributes, new Set([key])), ...(value !== undefined && { [key]: value }) },
    isEmpty = !Object.keys(changed).length && !element?.children.length;
  const extensions = [
    ...all.filter((one) => one !== own),
    ...(isEmpty
      ? []
      : [xml('x:ext', own?.attributes ?? { uri }, { name, attributes: changed, children: element?.children ?? [] })]),
  ];
  return extensions.length ? xml('x:extLst', null, extensions) : undefined;
}

class TableWriter {
  readonly #pivot: PivotTable;
  readonly #cache: PivotCache;
  readonly #root: XmlElement | undefined;
  readonly #idOf: (code: string) => number;
  readonly #items: readonly (readonly number[])[]; // for each field the places of its items in the cache, in the order they are shown
  readonly #places: readonly ReadonlyMap<string, number>[]; // and of each item the place in that list

  constructor(pivot: PivotTable, cache: PivotCache, root: XmlElement | undefined, idOf: (code: string) => number) {
    this.#pivot = pivot;
    this.#cache = cache;
    this.#root = child(root, 'x:pivotFields')?.children.length === cache.fields.length ? root : undefined;
    this.#idOf = idOf;
    const { rowFields = [], columnFields = [], pageFields = [], options = {} } = pivot,
      placed = new Set([...rowFields, ...columnFields, ...pageFields]);
    this.#items = cache.fields.map((field, i) => {
      const settings = settingsOf(pivot, cache.fields, i),
        { items = [] } = field,
        { order, hidden, collapsed, captions, sliced } = settings;
      return placed.has(i) || order || hidden || collapsed || captions || sliced
        ? orderOf(items, settings, field, options.listOrder !== false, {})
        : [];
    });
    this.#places = this.#items.map(
      (order, i) => new Map(order.map((item, place) => [itemKey(cache.fields[i]!.items![item]!), place])),
    );
  }

  write(): XmlElement {
    const pivot = this.#pivot,
      root = this.#root,
      { rowFields = [], columnFields = [], pageFields = [], dataFields = [], options = {}, body } = pivot,
      { dataLayout, valuesRow, empty, indent = 1 } = options;
    // The names of the data are the last of the columns if nobody says where they are.
    const across =
      dataFields.length > 1 && !rowFields.includes(VALUES) && !columnFields.includes(VALUES)
        ? [...columnFields, VALUES]
        : columnFields;
    const { fields } = this.#cache,
      layouts = [...rowFields, ...columnFields]
        .filter((field) => field >= 0)
        .map((field) => settingsOf(pivot, fields, field).layout),
      kept = (name: string) => child(root, name);
    const names = dataNames(pivot, fields),
      places = (axis: readonly number[]): readonly XmlElement[] => axis.map((x) => xml('x:field', { x }));
    return xml(
      'x:pivotTableDefinition',
      {
        ...(root ? without(root.attributes, KNOWN_ATTRIBUTES) : NEW_TABLE),
        dataCaption: 'Values',
        ...writeFields(options, OPTIONS),
        indent: indent === 1 ? '0' : indent,
        ...(layouts.every((layout) => layout !== 'tabular') && { outline: '1' }),
        ...(layouts.some(Boolean) && { compact: '0' }),
        ...(dataLayout !== 'tabular' && { outlineData: '1' }),
        ...(dataLayout && { compactData: '0' }),
        ...this.#dataPlace(rowFields, across),
        ...(empty === undefined && root && attribute(root, 'showMissing') === '0' && { showMissing: '0' }),
      },
      xml('x:location', { ref: pivot.range, ...this.#location(across, body) }),
      list(
        'x:pivotFields',
        fields.map((_, i) => this.#field(i)),
      ),
      list('x:rowFields', places(rowFields)),
      body && list('x:rowItems', this.#lines(body.rows, rowFields)),
      list('x:colFields', places(across)),
      body && list('x:colItems', this.#lines(body.columns, across)),
      list(
        'x:pageFields',
        pageFields.map((field) => this.#page(field)),
      ),
      list(
        'x:dataFields',
        dataFields.map((field, i) => this.#data(field, names[i]!, i)),
      ),
      this.#moved(kept('x:formats')),
      this.#moved(kept('x:conditionalFormats')),
      this.#moved(kept('x:chartFormats')),
      kept('x:pivotHierarchies'),
      kept('x:pivotTableStyleInfo') ?? xml('x:pivotTableStyleInfo'),
      list('x:filters', this.#filters()),
      kept('x:rowHierarchiesUsage'),
      kept('x:colHierarchiesUsage'),
      withExtension(root, EXTENSIONS.table, 'hideValuesRow', valuesRow ? undefined : '1'),
    );
  }

  // Where the names of the data are, said once more: without it Excel does not open a file that has them among the rows.
  #dataPlace(rows: readonly number[], columns: readonly number[]): Record<string, string | number | undefined> {
    const isInRows = rows.includes(VALUES), axis = isInRows ? rows : columns, at = axis.indexOf(VALUES);
    // With one kind of data there are no names, but where they would be is kept.
    if (at < 0) return { dataOnRows: attribute(this.#root, 'dataOnRows'), dataPosition: attribute(this.#root, 'dataPosition') };
    return { ...(isInRows && { dataOnRows: '1' }), ...(at < axis.length - 1 && { dataPosition: at }) };
  }

  #location(columns: readonly number[], body: PivotBody | undefined): Record<string, number | undefined> {
    const { rows = 0, columns: width = 0 } = this.#pivot.pageFields?.length
      ? (body?.pages ?? { rows: this.#pivot.pageFields.length, columns: 1 })
      : {};
    const { top, left } = body ?? shapeOf(this.#pivot, this.#cache.fields, { rows: 0, columns: 0 }),
      isOnlyData = columns.length === 1 && columns[0] === VALUES;
    return {
      firstHeaderRow: isOnlyData && top === 1 ? 0 : 1,
      firstDataRow: top, firstDataCol: left,
      ...(rows && { rowPageCount: rows, colPageCount: width }),
    };
  }

  #field(i: number): XmlElement {
    const pivot = this.#pivot,
      { rowFields = [], columnFields = [], pageFields = [], dataFields = [] } = pivot,
      { fields, calculated = [] } = this.#cache,
      settings = settingsOf(pivot, fields, i);
    const kept = [...elements(child(this.#root, 'x:pivotFields'), 'x:pivotField')][i],
      {
        hidden = [],
        collapsed = [],
        captions = [],
        subtotals, layout, showEmpty, totalsBelow, number, repeat, sortBy,
      } = settings;
    const axis = rowFields.includes(i)
      ? 'axisRow'
      : columnFields.includes(i)
        ? 'axisCol'
        : pageFields.includes(i)
          ? 'axisPage'
          : undefined;
    const isHidden = new Set(hidden.map(itemKey)),
      isClosed = new Set(collapsed.map(itemKey)),
      names = new Map(captions.map(([item, caption]) => [itemKey(item), caption]));
    const isFormula = new Set(calculated.filter(({ field }) => field === i).map(({ item }) => itemKey(item)));
    const items = this.#items[i]!.map((x) => {
      const key = itemKey(fields[i]!.items![x]!),
        caption = names.get(key);
      return xml('x:item', {
        n: caption && escapeInline(caption),
        h: isHidden.has(key) || undefined,
        f: isFormula.has(key) || undefined,
        sd: isClosed.has(key) ? '0' : undefined,
        x,
      });
    });
    const totals = subtotals === undefined ? ['default'] : subtotals.map((summary) => ITEM_OF.get(summary)!);
    return xml(
      'x:pivotField',
      {
        ...without(kept?.attributes, FIELD_ATTRIBUTES),
        ...writeFields(settings, FIELD),
        axis,
        dataField: dataFields.some(({ field }) => field === i) || undefined,
        numFmtId: number === undefined ? undefined : this.#idOf(number),
        ...(layout && { compact: '0' }),
        ...(layout === 'tabular' && { outline: '0' }),
        ...(totalsBelow && { subtotalTop: '0' }),
        ...(!showEmpty && { showAll: '0' }),
        ...(subtotals?.length === 0 && { defaultSubtotal: '0' }),
        ...Object.fromEntries(SUBTOTALS.filter(({ summary }) => subtotals?.includes(summary)).map((one) => [one.attribute, '1'])),
      },
      list('x:items', items.length ? [...items, ...totals.map((t) => xml('x:item', { t }))] : []),
      sortBy !== undefined && this.#sort(kept, sortBy),
      withExtension(kept, EXTENSIONS.field, 'fillDownLabels', repeat ? '1' : undefined),
    );
  }

  #sort(kept: XmlElement | undefined, data: number): XmlElement {
    const own = child(kept, 'x:autoSortScope');
    if (attribute(child(own, 'x:pivotArea', 'x:references', 'x:reference', 'x:x'), 'v') === String(data)) return own!;
    return xml(
      'x:autoSortScope', null,
      xml(
        'x:pivotArea',
        { dataOnly: '0', outline: '0', fieldPosition: '0' },
        xml(
          'x:references',
          { count: 1 },
          xml('x:reference', { field: DATA_FIELD, count: 1, selected: '0' }, xml('x:x', { v: data })),
        ),
      ),
    );
  }

  // Each line says only what is different from the line before.
  #lines(lines: readonly PivotLine[], axis: readonly number[]): XmlElement[] {
    const names = axis.indexOf(VALUES),
      own = axis.filter((field) => field !== VALUES),
      item = (v: number): XmlElement => xml('x:x', { v: v || undefined });
    let before: readonly number[] = [];
    return lines.map(({ items = [], kind, data, function: summary }) => {
      const several = { i: data || undefined };
      if (kind === 'grand' || kind === 'blank')
        return xml(
          'x:i',
          { t: kind, ...(kind === 'grand' ? several : { r: Math.max(0, before.length - 1) || undefined }) },
          item(kind === 'grand' ? 0 : (before.at(-1) ?? 0)),
        );
      const path = items.map((value, level) => this.#places[own[level]!]?.get(itemKey(value)) ?? 0);
      // One that heads the values of its items has no value itself.
      if (names >= 0 && data !== undefined && names <= path.length && (kind === undefined || names < path.length))
        path.splice(names, 0, data);
      let same = 0;
      while (kind === undefined && same < path.length - 1 && same < before.length && path[same] === before[same]) same++;
      if (kind !== undefined) while (same < path.length - 1 && path[same] === before[same]) same++;
      before = path;
      return xml(
        'x:i',
        { t: kind && (summary ? ITEM_OF.get(summary) : 'default'), r: same || undefined, ...several },
        path.length || !axis.length ? path.slice(same).map(item) : [item(0)],
      );
    });
  }

  #page(field: number): XmlElement {
    const kept = [...elements(child(this.#root, 'x:pageFields'), 'x:pageField')].find(
        (one) => Number(attribute(one, 'fld')) === field,
      ),
      { selected } = settingsOf(this.#pivot, this.#cache.fields, field);
    const item = selected === undefined ? undefined : this.#places[field]?.get(itemKey(selected));
    return xml('x:pageField', { fld: field, item, hier: '-1', ...without(kept?.attributes, new Set(['fld', 'item'])) });
  }

  #data({ field, function: summary, number, showAs }: PivotDataField, name: string, i: number): XmlElement {
    const kept = [...elements(child(this.#root, 'x:dataFields'), 'x:dataField')][i],
      { as, field: along = 0, item } = showAs ?? {},
      isModern = as !== undefined && MODERN.has(as);
    const base =
      item && typeof item === 'object' && 'step' in item
        ? item.step === 1
          ? NEXT
          : PREVIOUS
        : item === undefined
          ? 0
          : (this.#places[along]?.get(itemKey(item)) ?? 0);
    return xml(
      'x:dataField',
      {
        name: escapeInline(name),
        fld: field,
        subtotal: summary === 'sum' ? undefined : summary,
        showDataAs: isModern ? undefined : as,
        baseField: as && NEEDS_FIELD.has(as) ? along : 0,
        baseItem: as && NEEDS_ITEM.has(as) ? base : 0,
        numFmtId: number === undefined ? undefined : this.#idOf(number),
      },
      withExtension(kept, EXTENSIONS.data, 'pivotShowAs', isModern ? as : undefined),
    );
  }

  // ---- filters ----

  #filters(): XmlElement[] {
    const { fields } = this.#cache,
      known = [...elements(child(this.#root, 'x:filters'), 'x:filter')],
      read =
        this.#root &&
        readPivotTable(
          this.#root,
          undefined,
          () => '',
          () => undefined,
          fields,
        );
    let id = Math.max(0, ...known.map((one) => Number(attribute(one, 'id') ?? 0)));
    return fields.flatMap((_, field) => {
      const { filters = [] } = settingsOf(this.#pivot, fields, field);
      if (!filters.length) return [];
      return read && equal(filters, settingsOf(read, fields, field).filters)
        ? known.filter((one) => Number(attribute(one, 'fld')) === field)
        : filters.map((filter) => writeFilter(filter, field, ++id));
    });
  }

  // ---- formats of single items ----

  // They name items by their places, which may have changed. What is of items that are gone goes too.
  #moved(formats: XmlElement | undefined): XmlElement | undefined {
    if (!formats) return undefined;
    const old = [...elements(child(this.#root, 'x:pivotFields'), 'x:pivotField')].map((field) =>
      [...elements(child(field, 'x:items'), 'x:item')].map(({ attributes: { x } }) => (x === undefined ? undefined : Number(x))),
    );
    const move = (field: number, place: number): number | undefined => {
      if (field === DATA_FIELD || field === VALUES) return place < (this.#pivot.dataFields?.length ?? 0) ? place : undefined;
      const item = old[field]?.[place],
        now = item === undefined ? undefined : this.#items[field]?.indexOf(item);
      return now === undefined || now < 0 ? undefined : now;
    };
    const visit = (element: XmlElement, field: number): XmlElement | undefined => {
      if (element.name === 'x:x' && field !== -1) {
        const place = move(field, Number(attribute(element, 'v') ?? 0));
        return place === undefined ? undefined : { ...element, attributes: { v: String(place) } };
      }
      const own = element.name === 'x:reference' ? Number(attribute(element, 'field') ?? -1) : field,
        children: XmlNode[] = [];
      for (const node of element.children) {
        const moved = isElement(node) ? visit(node, own) : node;
        if (moved === undefined) return undefined;
        children.push(moved);
      }
      return { ...element, children };
    };
    return list(
      formats.name,
      [...elements(formats)].flatMap((format) => visit(format, -1) ?? []),
    );
  }
}

// ---- filters ----

const OPERATORS: readonly (readonly [end: RegExp, ...operators: readonly string[]])[] = [
  [/NotBetween$/, 'lessThan', 'greaterThan'],
  [/Between$/, 'greaterThanOrEqual', 'lessThanOrEqual'],
  [/Not(Equal|BeginsWith|EndsWith|Contains)$/, 'notEqual'],
  [/(Greater|Newer)ThanOrEqual$/, 'greaterThanOrEqual'],
  [/(Greater|Newer)Than$/, 'greaterThan'],
  [/(Less|Older)ThanOrEqual$/, 'lessThanOrEqual'],
  [/(Less|Older)Than$/, 'lessThan'],
  [/^(caption|value|date)/, 'equal'],
];
const FIRST_ONES = ['count', 'percent', 'sum'];
// Excel says so of all filters for dates, and timelines need it.
const WHOLE_DAYS = xml('x:extLst', null, xml('x:ext', { uri: '{0605FD5F-26C8-4aeb-8148-2DB25E43C511}' }, xml('x15:pivotFilter', { useWholeDay: 1 })));

function writeFilter({ type, values = [], data, bottom }: PivotFilter, field: number, id: number): XmlElement {
  const isCaption = type.startsWith('caption'), [, ...operators] = OPERATORS.find(([end]) => end.test(type)) ?? [];
  const pattern = (value: string | number): string =>
    /BeginsWith$/.test(type)
      ? `${value}*`
      : /EndsWith$/.test(type)
        ? `*${value}`
        : /Contains$/.test(type)
          ? `*${value}*`
          : String(value);
  const tests = operators.map((operator, i) =>
    xml('x:customFilter', {
      operator: operator === 'equal' ? undefined : operator,
      val: escapeInline(pattern(values[i] ?? values[0] ?? '')),
    }),
  );
  const test = FIRST_ONES.includes(type)
    ? xml('x:top10', {
        top: bottom ? '0' : undefined,
        percent: type === 'percent' || undefined,
        val: values[0] ?? 10,
        filterVal: values[0] ?? 10,
      })
    : tests.length
      ? xml('x:customFilters', { and: /(?<!Not)Between$/.test(type) || undefined }, tests)
      : xml('x:dynamicFilter', { type });
  const [first, second] = isCaption ? values.map((value) => escapeInline(String(value))) : [];
  return xml(
    'x:filter',
    { fld: field, type, evalOrder: '-1', id, iMeasureFld: data, stringValue1: first, stringValue2: second },
    xml('x:autoFilter', { ref: 'A1' }, xml('x:filterColumn', { colId: '0' }, test)),
    type.startsWith('date') && WHOLE_DAYS,
  );
}
