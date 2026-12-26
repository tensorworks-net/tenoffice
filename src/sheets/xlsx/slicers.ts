// Slicers and timelines, as far as it takes to show them: how they look is in a part of the sheet, what they filter in one
// of the workbook. All parts are kept as they are, and written back.
import type { Package } from '../../core/package/opc.ts';
import { attribute, child, elements, type XmlElement } from '../../core/package/xml.ts';
import { emu } from '../../core/units.ts';
import type { PivotCache, Scalar, SheetDrawing, SlicedPivot, Slicer, SlicerItems } from '../model.ts';
import { parseExtra } from './extra.ts';
import { isYes, unescape } from './fields.ts';

type Load = (what: string, part: string | undefined) => XmlElement | undefined;

const LEVELS = ['years', 'quarters', 'months', 'days'] as const;

// Binary files have them in records that are not read.
const partsOf = (file: Package, source: string, kind: string): string[] =>
  file
    .relationships(source)
    .filter(({ type, external, target }) => type === kind && !external && file.type(target).endsWith('xml'))
    .map(({ target }) => target);

// ---- what they filter ----

export function readSlicerCaches(
  file: Package, workbook: string, load: Load, pivotCaches: readonly PivotCache[],
): ReadonlyMap<string, SlicerItems> {
  const caches = new Map<string, SlicerItems>();
  for (const [kind, read] of [
    ['slicerCache', readItems],
    ['timelineCache', readDates],
  ] as const) {
    for (const part of partsOf(file, workbook, kind)) {
      const root = load('slicers', part),
        items = root && read(root, pivotCaches);
      if (items) caches.set(attribute(root, 'name') ?? '', items);
    }
  }
  return caches;
}

// The fields of pivot tables that slicers filter, whether they are shown in the table or not: names by `sheet!table`.
export function readSlicedFields(file: Package, workbook: string, load: Load): ReadonlyMap<string, readonly string[]> {
  const fields = new Map<string, string[]>();
  for (const part of partsOf(file, workbook, 'slicerCache')) {
    const root = load('slicers', part), name = attribute(root, 'sourceName');
    if (name === undefined) continue;
    for (const [sheet, table] of pivotsOf(root)) {
      const key = `${sheet}!${table}`;
      fields.set(key, [...fields.get(key) ?? [], unescape(name)]);
    }
  }
  return fields;
}

// A field in a cube goes by another name than in the pivot tables.
function slicedBy(root: XmlElement): { readonly field?: string; readonly pivots?: readonly SlicedPivot[] } {
  const field = unescape(attribute(root, 'sourceName') ?? ''), pivots = pivotsOf(root).map(([sheet, name]) => ({ sheet, name }));
  return field && pivots.length ? { field, pivots } : {};
}

// The pivot tables that a slicer filters: the ids of their sheets, and their names.
const pivotsOf = (root: XmlElement | undefined): (readonly [sheet: string, name: string])[] =>
  ['x14', 'x15'].flatMap((prefix) => [...elements(child(root, `${prefix}:pivotTables`), `${prefix}:pivotTable`)]).map(({ attributes: { tabId = '', name = '' } }) => [tabId, unescape(name)]);

function readItems(root: XmlElement, pivotCaches: readonly PivotCache[]): SlicerItems | undefined {
  const { tableId, column, sortOrder } =
    [...elements(child(root, 'x14:extLst'))].flatMap((extension) => [...elements(extension, 'x15:tableSlicerCache')])[0]
      ?.attributes ?? {};
  if (tableId !== undefined)
    return { from: 'table', table: tableId, column: Number(column) - 1, ...(sortOrder === 'descending' && { descending: true }) };
  const data = child(root, 'x14:data'), tabular = child(data, 'x14:tabular');
  if (!tabular) return readCubeItems(child(data, 'x14:olap'));
  // The numbers of the items are those of the field in the cache of the pivot tables.
  const field = unescape(attribute(root, 'sourceName') ?? ''), id = `pivotCacheId="${attribute(tabular, 'pivotCacheId') ?? ''}"`;
  const fields = pivotCaches.flatMap(({ fields, xml = '' }) =>
    fields.filter(({ name }) => name === field).map(({ items = [] }) => ({ items, isOwn: xml.includes(id) })),
  );
  const { items: values = [] } = fields.find(({ isOwn }) => isOwn) ?? fields[0] ?? {};
  const list = [...elements(child(tabular, 'x14:items'), 'x14:i')].map(({ attributes: { x, s, nd } }) => {
    const value = values[Number(x)] ?? null, text = textOf(value);
    return { text, ...(value !== text && { value }), ...(isYes(s) && { chosen: true }), ...(isYes(nd) && { empty: true }) };
  });
  return { from: 'pivot', list: list.toSorted((a, b) => Number(a.empty ?? false) - Number(b.empty ?? false)), ...slicedBy(root) };
}

const textOf = (value: Scalar | null): string =>
  value === null || value === ''
    ? '(blank)'
    : typeof value === 'object'
      ? value.error
      : typeof value === 'boolean'
        ? String(value).toUpperCase()
        : String(value);

// Of a cube there are the names that were in sight last, for one level of its hierarchy or for some.
function readCubeItems(cube: XmlElement | undefined): SlicerItems | undefined {
  if (!cube) return undefined;
  const chosen = new Set(
    [...elements(child(cube, 'x14:selections'), 'x14:selection')].map((selection) => attribute(selection, 'n')),
  );
  const items = [...elements(child(cube, 'x14:levels'), 'x14:level')]
    .flatMap((level) => [...elements(child(level, 'x14:ranges'), 'x14:range')])
    .flatMap((range) => [...elements(range, 'x14:i')]);
  const isAll = !items.some(({ attributes: { n } }) => chosen.has(n));
  return {
    from: 'pivot',
    list: items.map(({ attributes: { n, c, nd } }) => ({
      text: unescape(c ?? n ?? ''),
      ...((isAll || chosen.has(n)) && { chosen: true }),
      ...(isYes(nd) && { empty: true }),
    })),
  };
}

const dayOf = (element: XmlElement | undefined, name: string): string | undefined =>
  /^\d{4}-\d\d-\d\d/.exec(attribute(element, name) ?? '')?.[0];

function readDates(root: XmlElement): SlicerItems | undefined {
  const state = child(root, 'x15:state'), bounds = child(state, 'x15:bounds'), selection = child(state, 'x15:selection');
  const start = dayOf(bounds, 'startDate'),
    end = dayOf(bounds, 'endDate'),
    first = dayOf(selection, 'startDate'),
    last = dayOf(selection, 'endDate');
  if (start === undefined || end === undefined) return undefined;
  return {
    from: 'dates', level: 'months', start, end, ...slicedBy(root),
    ...(first !== undefined && last !== undefined && { chosen: { start: first, end: last } }),
  };
}

// ---- how they look ----

// The slicers and timelines of a sheet by their names.
export function readSlicers(
  file: Package, sheet: string, load: Load,
  caches: ReadonlyMap<string, SlicerItems>,
): ReadonlyMap<string, Slicer> {
  const views = (['slicer', 'timeline'] as const).flatMap((kind) =>
    partsOf(file, sheet, kind).flatMap((part) => [...elements(load('slicers', part))]),
  );
  return new Map(
    views.flatMap((view) => {
      const {
          name = '',
          cache = '',
          caption = name,
          showCaption,
          showHeader = showCaption,
          style, columnCount, rowHeight, startItem,
        } = view.attributes,
        items = caches.get(cache);
      if (!items) return [];
      const shown: Slicer = {
        ...((showHeader === undefined || isYes(showHeader)) && { caption: unescape(caption) }),
        ...(style && { style }),
        ...(Number(columnCount) > 1 && { columns: Number(columnCount) }),
        ...(Number(rowHeight) > 0 && { rowHeight: emu(Number(rowHeight)) }),
        ...(Number(startItem) > 0 && { first: Math.floor(Number(startItem) / Math.max(1, Number(columnCount) || 1)) }),
        items: items.from === 'dates' ? { ...items, ...readScale(view) } : items,
      };
      return [[name, shown] as const];
    }),
  );
}

function readScale(view: XmlElement): Partial<SlicerItems & { from: 'dates' }> {
  const { level = '2', showSelectionLabel, showTimeLevel, showHorizontalScrollbar } = view.attributes,
    scroll = dayOf(view, 'scrollPosition');
  const hides = (
    [
      ['selection', showSelectionLabel],
      ['level', showTimeLevel],
      ['scrollbar', showHorizontalScrollbar],
    ] as const
  ).flatMap(([what, shown]) => (shown !== undefined && !isYes(shown) ? [what] : []));
  return { level: LEVELS[Number(level)] ?? 'months', ...(scroll !== undefined && { scroll }), ...(hides.length && { hides }) };
}

// The drawing of one says nothing but its name.
export const withSlicers = (drawings: readonly SheetDrawing[], slicers: ReadonlyMap<string, Slicer>): readonly SheetDrawing[] =>
  drawings.map((one) => {
    const slicer = one.drawing.type === 'object' ? slicers.get(nameIn(parseExtra(one.drawing.extra)) ?? '') : undefined;
    return slicer ? { ...one, slicer } : one;
  });

const nameIn = (element: XmlElement | undefined): string | undefined =>
  element?.name === 'sle:slicer' || element?.name === 'tsle:timeslicer'
    ? attribute(element, 'name')
    : [...elements(element)].map(nameIn).find((name) => name !== undefined);
