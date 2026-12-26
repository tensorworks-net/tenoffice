// Slicers and timelines: how each looks is in a part of its sheet, what it filters in one of the workbook, its cache.
// slicers-write.ts makes both anew.
import { frameInParent } from '../../core/drawing/geometry/transform.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import type { Package } from '../../core/package/opc.ts';
import { attribute, child, elements, serialize, xml, type XmlElement } from '../../core/package/xml.ts';
import { emu } from '../../core/units.ts';
import type { PivotCache, Sheet, SheetDrawing, SlicedPivot, Slicer, SlicerItems, Workbook } from '../model.ts';
import { captionOf } from '../pivots/fields.ts';
import { parseExtra } from './extra.ts';
import { isYes, plain, readFields, unescape, type Fields } from './fields.ts';
import { TYPES } from './names.ts';
import { columnIds } from './tables.ts';

export type Items<From extends SlicerItems['from']> = Extract<SlicerItems, { readonly from: From }>;
export type SlicerKind = 'slicer' | 'timeline';
type Load = (what: string, part: string | undefined) => XmlElement | undefined;
type Caches = Readonly<Record<string, PivotCache>>;

// Where the parts of each kind are.
const MS = 'http://schemas.microsoft.com/office/';
export const SLICER_PARTS = {
  slicer: {
    cache: { directory: 'slicerCaches', type: TYPES.slicerCache, uri: `${MS}2007/relationships/slicerCache` },
    views: { directory: 'slicers', type: TYPES.slicers, uri: `${MS}2007/relationships/slicer` },
  },
  timeline: {
    cache: { directory: 'timelineCaches', type: TYPES.timelineCache, uri: `${MS}2011/relationships/timelineCache` },
    views: { directory: 'timelines', type: TYPES.timelines, uri: `${MS}2011/relationships/timeline` },
  },
} as const;
// Which extensions of the workbook and of a sheet name them. What filters a table is in lists of its own.
export const IN_WORKBOOK = {
  pivots: '{876F7934-8845-4945-9796-88D515C7AA90}', slicer: '{BBE1A952-AA13-448e-AADC-164F8A28A991}',
  timelinePivots: '{A2CB5862-8E78-49c6-8D9D-AF26E26ADB89}', timeline: '{D0CA8CA8-9F24-4464-BF8E-62219DCF47F9}',
  table: '{46BE6895-7355-4a93-B00E-2C351335B9C9}',
};
export const IN_SHEET = {
  slicer: '{A8765BA9-456A-4dab-B4F3-ACF838C121DE}', table: '{3A4CF648-6AED-40f4-86FF-DC5316D8AED3}',
  timeline: '{7E03D99C-DC04-49d9-9315-930204A7B6E9}',
};
export const inCapitals = (uris: Readonly<Record<string, string>>): string[] => Object.values(uris).map((uri) => uri.toUpperCase());
export const LEVELS = ['years', 'quarters', 'months', 'days'] as const;

// ---- settings that are the same in both directions ----

const NO_DATA = [['showItemsWithNoData', 'inPlace'], ['none', 'plain']] as const;
const onlyOff = { read: (value: string): false | undefined => (isYes(value) ? undefined : false), write: (is: false | undefined) => (is === false ? '0' : undefined) };
type Order = Pick<Items<'pivot'>, 'descending' | 'listOrder' | 'noData'>;
export const ORDER: Fields<Order> = {
  descending: ['sortOrder', { read: (value) => value === 'descending' || undefined, write: (is) => (is ? 'descending' : undefined) }],
  listOrder: ['customListSort', onlyOff],
  noData: ['crossFilter', { read: (value) => NO_DATA.find(([name]) => name === value)?.[1], write: (is) => NO_DATA.find(([, own]) => own === is)?.[0] }],
};
export const GONE: Fields<Pick<Items<'pivot'>, 'gone'>> = { gone: ['showMissing', onlyOff] };
export const VIEW: Fields<Pick<Slicer, 'style'>> = { style: ['style', plain] };
export const HIDES = { selection: 'showSelectionLabel', level: 'showTimeLevel', scrollbar: 'showHorizontalScrollbar' } as const;

const extensionsOf = (root: XmlElement | undefined): XmlElement[] =>
  ['x14:extLst', 'x:extLst'].flatMap((name) => elements(child(root, name))).flatMap((extension) => [...elements(extension)]);
const readOrder = (settings: XmlElement, root: XmlElement): Order => ({
  ...readFields(settings, ORDER),
  ...(extensionsOf(root).some(({ name }) => name === 'x15:slicerCacheHideItemsWithNoData') && { noData: 'hidden' }),
});

const partsOf = (file: Package, source: string, kind: string): string[] =>
  file
    .relationships(source)
    .filter(({ type, external }) => type.toLowerCase() === kind.toLowerCase() && !external)
    .map(({ target }) => target);

// ---- what they filter ----

// Caches by their names, in small letters. Ids of tables are there, but of their columns only the numbers: see `withColumns`.
export function readSlicerCaches(file: Package, workbook: string, load: Load, pivotCaches: Caches): ReadonlyMap<string, SlicerItems> {
  const caches = new Map<string, SlicerItems>();
  for (const [kind, read] of [['slicerCache', readItems], ['timelineCache', readDates]] as const) {
    for (const part of partsOf(file, workbook, kind)) {
      const root = load('slicers', part), items = root && read(root, pivotCaches);
      if (items) caches.set(keyOf(attribute(root, 'name')), items);
    }
  }
  return caches;
}
const keyOf = (name = ''): string => unescape(name).toLowerCase();

// The fields of pivot tables that slicers filter, whether they are shown in the table or not: names by `sheet!table`.
export function slicedFields(caches: Iterable<SlicerItems>): ReadonlyMap<string, readonly string[]> {
  const fields = new Map<string, string[]>();
  for (const items of caches) {
    if (items.from !== 'pivot' || items.field === undefined) continue;
    for (const { sheet, name } of items.pivots ?? []) fields.set(`${sheet}!${name}`, [...fields.get(`${sheet}!${name}`) ?? [], items.field]);
  }
  return fields;
}

// The field, and the tables: the ids of their sheets, and their names.
function readSliced(root: XmlElement, pivotCacheId: string | undefined, caches: Caches): Pick<Items<'pivot'>, 'field' | 'pivots' | 'data'> {
  const field = unescape(attribute(root, 'sourceName') ?? '');
  const pivots = ['x14', 'x15'].flatMap((prefix) => elements(child(root, `${prefix}:pivotTables`), `${prefix}:pivotTable`))
    .map(({ attributes: { tabId = '', name = '' } }): SlicedPivot => ({ sheet: tabId, name: unescape(name) }));
  const data = pivots.length ? undefined : cacheWith(pivotCacheId, caches);
  return { ...(field && { field }), ...(pivots.length && { pivots }), ...(data !== undefined && { data }) };
}

// The number that slicers know a cache by is in an extension of it; without one it is that of the cache in the workbook.
const cacheWith = (id: string | undefined, caches: Caches): string | undefined =>
  (id === undefined ? undefined : Object.entries(caches).find(([, { xml }]) => xml?.includes(`pivotCacheId="${id}"`))?.[0] ?? (Object.hasOwn(caches, id) ? id : undefined));

function readItems(root: XmlElement, caches: Caches): SlicerItems | undefined {
  const table = extensionsOf(root).find(({ name }) => name === 'x15:tableSlicerCache');
  if (table) {
    const { tableId = '', column } = table.attributes;
    return { from: 'table', table: tableId, column: Number(column), ...readOrder(table, root) };
  }
  const data = child(root, 'x14:data'), tabular = child(data, 'x14:tabular');
  if (!tabular) return readCubeItems(root, child(data, 'x14:olap'));
  // Items go by their places in the field of the pivot tables' data.
  const id = attribute(tabular, 'pivotCacheId'), sliced = readSliced(root, id, caches), { field } = sliced;
  const found = cacheWith(id, caches), cache = found === undefined ? Object.values(caches).find(({ fields }) => fields.some(({ name }) => name === field)) : entryOf(caches, found);
  const own = cache?.fields.find(({ name }) => name === field), values = own?.items ?? [];
  const list = elements(child(tabular, 'x14:items'), 'x14:i').flatMap(({ attributes: { x = '0', s, nd } }) => {
    const value = values[Number(x)];
    if (value === undefined && values.length) return [];
    const text = captionOf(value ?? null, {}, own);
    return [{ text, ...(value !== text && { value: value ?? null }), ...(isYes(s) && { chosen: true }), ...(isYes(nd) && { empty: true }) }];
  });
  return { from: 'pivot', list, ...sliced, ...readFields(tabular, GONE), ...readOrder(tabular, root) };
}

// Of a cube there are the names that were in sight last, for one level of its hierarchy or for some.
function readCubeItems(root: XmlElement, cube: XmlElement | undefined): SlicerItems | undefined {
  if (!cube) return undefined;
  const chosen = new Set(elements(child(cube, 'x14:selections'), 'x14:selection').map((selection) => attribute(selection, 'n')));
  const items = elements(child(cube, 'x14:levels'), 'x14:level')
    .flatMap((level) => elements(child(level, 'x14:ranges'), 'x14:range'))
    .flatMap((range) => elements(range, 'x14:i'));
  const isAll = !items.some(({ attributes: { n } }) => chosen.has(n));
  const list = items.map(({ attributes: { n, c, nd } }) => ({
    text: unescape(c ?? n ?? ''), ...((isAll || chosen.has(n)) && { chosen: true }), ...(isYes(nd) && { empty: true }),
  }));
  return { from: 'pivot', list, cube: serialize(root) };
}

const dayOf = (element: XmlElement | undefined, name: string): string | undefined => /^\d{4}-\d\d-\d\d/.exec(attribute(element, name) ?? '')?.[0];

function readDates(root: XmlElement, caches: Caches): SlicerItems | undefined {
  const state = child(root, 'x15:state'), bounds = child(state, 'x15:bounds'), selection = child(state, 'x15:selection');
  const start = dayOf(bounds, 'startDate'), end = dayOf(bounds, 'endDate'), first = dayOf(selection, 'startDate'), last = dayOf(selection, 'endDate');
  if (start === undefined || end === undefined) return undefined;
  return {
    from: 'dates', level: 'months', start, end, ...readSliced(root, attribute(state, 'pivotCacheId'), caches),
    ...(first !== undefined && last !== undefined && { chosen: { start: first, end: last } }),
  };
}

// ---- how they look ----

// The slicers and timelines of a sheet by their names, in small letters.
export function readSlicers(file: Package, sheet: string, load: Load, caches: ReadonlyMap<string, SlicerItems>): ReadonlyMap<string, Slicer> {
  const views = (['slicer', 'timeline'] as const).flatMap((kind) =>
    partsOf(file, sheet, kind).flatMap((part) => [...elements(load('slicers', part))]),
  );
  return new Map(
    views.flatMap((view) => {
      const { name = '', cache = '', caption = name, showCaption, showHeader = showCaption, columnCount, rowHeight, startItem, lockedPosition, level } = view.attributes;
      const items = caches.get(keyOf(cache)), columns = Math.max(1, Number(columnCount) || 1);
      if (!items) return [];
      const slicer: Slicer = {
        ...((showHeader === undefined || isYes(showHeader)) && { caption: unescape(caption) }),
        ...readFields(view, VIEW),
        ...(columns > 1 && { columns }),
        ...(Number(rowHeight) > 0 && { rowHeight: emu(Number(rowHeight)) }),
        ...(Number(startItem) > 0 && { first: Math.floor(Number(startItem) / columns) }),
        ...(isYes(lockedPosition) && { locked: true }),
        cache: unescape(cache),
        items: items.from === 'dates' ? { ...items, ...readScale(view) }
          : items.from === 'pivot' && items.cube !== undefined ? { ...items, cube: serialize(xml('x14:slicer', { level })) + items.cube } : items,
      };
      return [[keyOf(name), slicer] as const];
    }),
  );
}

function readScale(view: XmlElement): Partial<Items<'dates'>> {
  const scroll = dayOf(view, 'scrollPosition');
  const hides = (Object.keys(HIDES) as (keyof typeof HIDES)[]).filter((what) => !isYes(attribute(view, HIDES[what]) ?? '1'));
  return { level: LEVELS[Number(attribute(view, 'level') ?? 2)] ?? 'months', ...(scroll !== undefined && { scroll }), ...(hides.length && { hides }) };
}

// The drawing of one says nothing but its name. Those that nothing is known of are left out: Office repairs files with such.
export const withSlicers = (
  drawings: readonly SheetDrawing[], slicers: ReadonlyMap<string, Slicer>, onLost: (name: string) => void,
): readonly SheetDrawing[] =>
  drawings.flatMap((one) => {
    const name = one.drawing.type === 'object' ? nameIn(parseExtra(one.drawing.extra)) : undefined, slicer = slicers.get(keyOf(name));
    if (name === undefined) return [one];
    if (!slicer) return onLost(unescape(name)), [];
    const { extra: _, instead: _instead, image: _image, frame: _frame, ...drawing } = one.drawing as Extract<Drawing, { type: 'object' }>;
    return [{ ...one, drawing: { ...drawing, name: unescape(name) }, slicer }];
  });

// A slicer in a group is a drawing of its own here, at the same place, for only that can be worked with.
export function withoutSlicers(drawing: Drawing): { readonly rest?: Drawing; readonly slicers: readonly Pick<SheetDrawing, 'anchor' | 'drawing'>[] } {
  if (drawing.type !== 'group') return { rest: drawing, slicers: [] };
  const { inner, frame = inner } = drawing, slicers: Pick<SheetDrawing, 'anchor' | 'drawing'>[] = [];
  const children = drawing.children.flatMap((child): readonly Drawing[] => {
    const own = frameInParent(child.frame ?? inner, { frame, inner }), { x, y, width, height } = own;
    if (child.type === 'object' && nameIn(parseExtra(child.extra)) !== undefined) return slicers.push({ anchor: { x, y, width, height }, drawing: child }), [];
    if (child.type !== 'group') return [child];
    const deeper = withoutSlicers({ ...child, frame: own });
    slicers.push(...deeper.slicers);
    return deeper.slicers.length ? (deeper.rest ? [{ ...deeper.rest, ...(child.frame && { frame: child.frame }) }] : []) : [child];
  });
  return slicers.length ? { ...(children.length && { rest: { ...drawing, children } }), slicers } : { rest: drawing, slicers };
}

const nameIn = (element: XmlElement | undefined): string | undefined =>
  (element?.name === 'sle:slicer' || element?.name === 'tsle:timeslicer' ? attribute(element, 'name')
    : elements(element).map(nameIn).find((name) => name !== undefined));

// With the places of the columns that slicers filter, once all tables are known.
export function withColumns(sheets: readonly Sheet[]): readonly Sheet[] {
  if (!sheets.some(({ drawings = [] }) => drawings.some(({ slicer }) => slicer?.items.from === 'table'))) return sheets;
  const tables = new Map(sheets.flatMap(({ tables = [] }) => tables.map((table) => [table.id, table] as const)));
  const placed = (one: SheetDrawing): SheetDrawing => {
    const { slicer } = one;
    if (slicer?.items.from !== 'table') return one;
    const { items } = slicer, table = tables.get(items.table), column = table ? columnIds(table).indexOf(items.column) : -1;
    return { ...one, slicer: { ...slicer, items: { ...items, column: column < 0 ? Math.max(0, items.column - 1) : column } } };
  };
  return sheets.map((sheet) => (sheet.drawings ? { ...sheet, drawings: sheet.drawings.map(placed) } : sheet));
}

// Every cache is also a name without a value, for the formulas that ask what is chosen.
export const isNameOfCache = ({ name, formula }: Workbook['names'][number], caches: ReadonlyMap<string, SlicerItems>): boolean =>
  formula === '#N/A' && caches.has(name.toLowerCase());
