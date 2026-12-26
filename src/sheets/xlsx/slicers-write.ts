// Slicers and timelines, all written from the model: a cache for each filter, with what is chosen in it, and the views of it
// on the sheets. `planSlicers` says beforehand which there are and what they are called, for the workbook, its sheets and
// the data of its pivot tables all have to know that.
import type { Warning } from '../../core/document/document.ts';
import type { Drawing, Shape } from '../../core/drawing/model.ts';
import type { Package } from '../../core/package/opc.ts';
import { attribute, child, elements, isElement, serialize, writeXml, xml, type XmlElement } from '../../core/package/xml.ts';
import { fromEmu } from '../../core/units.ts';
import type { SheetDrawing, Slicer, SlicerItems, Workbook } from '../model.ts';
import { chosenDays, shownBy, slicedOf, type Sliced } from '../pivots/sliced.ts';
import { itemKey } from '../pivots/values.ts';
import { parseExtra } from './extra.ts';
import { escapeInline, writeFields } from './fields.ts';
import { GONE, HIDES, IN_SHEET, IN_WORKBOOK, LEVELS, ORDER, SLICER_PARTS, VIEW, type Items, type SlicerKind } from './slicers.ts';
import { columnIds } from './tables.ts';
import type { PartTarget } from './write.ts';

export type SlicerPlace = SlicerKind | 'table';    // in which list of the workbook and of a sheet it is
export interface WrittenCache {
  readonly name: string;
  readonly place: SlicerPlace;
  readonly items: SlicerItems;
  readonly sliced?: Sliced;
}
export interface WrittenView {
  readonly name: string;                   // no two in the workbook are the same
  readonly place: SlicerPlace;
  readonly element: XmlElement;
}
export interface SlicerPlan {
  readonly caches: readonly WrittenCache[];
  readonly views: readonly SheetSlicers[]; // of each sheet
}
export type SheetSlicers = ReadonlyMap<SheetDrawing, WrittenView>;

const NO_VIEWS: SheetSlicers = new Map();
const kindOf = (place: SlicerPlace): SlicerKind => (place === 'timeline' ? 'timeline' : 'slicer');

// ---- the parts of the package ----

type Extensions = readonly (readonly [uri: string, content: XmlElement | false])[];
interface PivotData { readonly key: string; readonly number: number; readonly id: string }
const DATA_14 = '{725AE2AE-9491-48be-B2B4-4EB974FC3084}';

export interface SlicerWriter {
  readonly names: readonly XmlElement[];   // each cache is one, without a value
  // The definition of a cache of pivot tables with a number for slicers, if there are any.
  known(key: string, number: number, definition: XmlElement): XmlElement;
  views(sheet: number): SheetSlicers;
  // Writes the parts, and gives the ids of their relationships.
  writeCaches(file: Package, workbook: string, target: PartTarget, numbers: Omit<CacheNumbers, 'pivotCache'>): ReadonlyMap<SlicerPlace, readonly string[]>;
  // The lists of the workbook. Data that no pivot table shows is in one of its own.
  lists(data: readonly PivotData[], ids: ReadonlyMap<SlicerPlace, readonly string[]>): { readonly pivots: XmlElement | false; readonly extensions: Extensions };
}

export function slicerWriter(workbook: Workbook, extension: string, onWarning?: (warning: Warning) => void): SlicerWriter {
  const { caches, views } = planSlicers(workbook, onWarning), numbers = new Map<string, number>();
  const users = Map.groupBy(caches.filter(({ sliced }) => sliced), ({ sliced }) => sliced!.key);
  const shown = new Set(workbook.sheets.flatMap(({ pivots = [] }) => pivots.map(({ cache }) => cache)));
  return {
    names: caches.map(({ name }) => xml('x:definedName', { name: escapeInline(name) }, '#N/A')),
    known(key, number, definition) {
      if (!users.has(key)) return definition;
      const list = elements(child(definition, 'x:extLst')), own = list.find(({ attributes: { uri = '' } }) => uri.toUpperCase() === DATA_14.toUpperCase());
      const old = child(own, 'x14:pivotCacheDefinition'), said = Number(attribute(old, 'pivotCacheId') || NaN), used = new Set(numbers.values());
      let id = Math.max(1, Number.isInteger(said) && !used.has(said) ? said : number); // with 0 Excel does not open the file
      while (used.has(id)) id++;
      numbers.set(key, id);
      const now = xml('x:ext', { uri: DATA_14 }, { name: 'x14:pivotCacheDefinition', attributes: { ...old?.attributes, pivotCacheId: String(id) }, children: old?.children ?? [] });
      const others = definition.children.filter((node) => !isElement(node) || node.name !== 'x:extLst');
      return { ...definition, children: [...others, xml('x:extLst', null, list.filter((one) => one !== own), now)] };
    },
    views: (sheet) => views[sheet] ?? NO_VIEWS,
    writeCaches(file, source, target, places) {
      const ids = new Map<SlicerPlace, string[]>(), counts = { slicer: 0, timeline: 0 };
      for (const cache of caches) {
        const kind = kindOf(cache.place), { directory, type, uri } = SLICER_PARTS[kind].cache;
        const part = `/xl/${directory}/${kind}Cache${++counts[kind]}.${kind === 'timeline' ? 'xml' : extension}`;
        putPart(file, part, type, writeSlicerCache(cache, workbook, { ...places, pivotCache: (key) => numbers.get(key) ?? 0 }), target);
        ids.set(cache.place, [...ids.get(cache.place) ?? [], file.relate(source, `${kind}Cache`, part, { uri })]);
      }
      return ids;
    },
    lists(data, ids) {
      const listed = (name: string, mine: readonly PivotData[]): XmlElement | false =>
        mine.length > 0 && xml(name, null, mine.map(({ number, id }) => xml('x:pivotCache', { 'cacheId': number, 'r:id': id })));
      const only = Map.groupBy(data, ({ key }) => (shown.has(key) || !users.has(key) ? undefined : users.get(key)!.some(({ place }) => place === 'slicer') ? 'slicer' : 'timeline'));
      const named = (list: string, name: string, place: SlicerPlace): XmlElement | false => {
        const own = ids.get(place);
        return own !== undefined && xml(list, null, own.map((id) => xml(name, { 'r:id': id })));
      };
      return {
        pivots: listed('x:pivotCaches', only.get(undefined) ?? []),
        extensions: [
          [IN_WORKBOOK.pivots, listed('x14:pivotCaches', only.get('slicer') ?? [])],
          [IN_WORKBOOK.slicer, named('x14:slicerCaches', 'x14:slicerCache', 'slicer')],
          [IN_WORKBOOK.timelinePivots, listed('x15:timelineCachePivotCaches', only.get('timeline') ?? [])],
          [IN_WORKBOOK.timeline, named('x15:timelineCacheRefs', 'x15:timelineCacheRef', 'timeline')],
          [IN_WORKBOOK.table, named('x15:slicerCaches', 'x14:slicerCache', 'table')],
        ],
      };
    },
  };
}

// The views of a sheet, one part for each kind; gives the extensions that name them.
export function writeViews(
  file: Package, sheet: string, slicers: SheetSlicers, target: PartTarget, free: (name: string, extension: string) => string,
): Extensions {
  const all = Map.groupBy(slicers.values(), ({ place }) => place);
  return ([['slicer', 'x14:slicerList', 'x14:slicer'], ['table', 'x14:slicerList', 'x14:slicer'], ['timeline', 'x15:timelineRefs', 'x15:timelineRef']] as const).map(([place, list, name]) => {
    const views = all.get(place), kind = kindOf(place), { directory, type, uri } = SLICER_PARTS[kind].views;
    if (!views) return [IN_SHEET[place], false];
    const part = free(`${directory}/${kind}`, kind === 'timeline' ? 'xml' : target.extension);
    putPart(file, part, type, xml(kind === 'timeline' ? 'x15:timelines' : 'x14:slicers', null, views.map(({ element }) => element)), target);
    return [IN_SHEET[place], xml(list, null, xml(name, { 'r:id': file.relate(sheet, kind, part, { uri }) }))];
  });
}

// Timelines are XML in binary files too.
function putPart(file: Package, part: string, type: string, element: XmlElement, target: PartTarget): void {
  if (element.name.startsWith('x15:')) file.set(part, type, writeXml(element, { prefix: 'x15' }));
  else target.put(file, part, type, element);
}

// ---- which there are ----

export function planSlicers(workbook: Workbook, onWarning?: (warning: Warning) => void): SlicerPlan {
  const caches = new Map<string, WrittenCache>(), taken = new Set(workbook.names.map(({ name }) => name.toLowerCase())), names = new Set<string>();
  const cacheOf = (slicer: Slicer): WrittenCache | undefined => {
    const found = filterOf(workbook, slicer.items);
    if (!found) return undefined;
    const usual = slicer.cache ?? `${found.place === 'timeline' ? 'NativeTimeline' : 'Slicer'}_${found.field.replace(/[^\p{L}\p{N}_.]/gu, '_')}`;
    for (let at = 0; ; at++) {
      const name = at ? `${usual}${at}` : usual, key = name.toLowerCase(), known = caches.get(key);
      if (known ? !isSameFilter(known.items, slicer.items) : taken.has(key)) continue;
      const cache = known ?? { name, place: found.place, items: slicer.items, ...(found.sliced && { sliced: found.sliced }) };
      caches.set(key, cache);
      return cache;
    }
  };
  const views = workbook.sheets.map(({ drawings = [], name: where }) => {
    if (!drawings.some(({ slicer }) => slicer)) return NO_VIEWS;
    const own = new Map<SheetDrawing, WrittenView>();
    for (const one of drawings) {
      const { slicer, drawing: { name: given } } = one;
      if (!slicer) continue;
      const cache = cacheOf(slicer);
      if (!cache) {
        onWarning?.({ message: `The slicer ${given ?? slicer.caption ?? ''} is left out, for what it filters is gone`, where });
        continue;
      }
      const name = unlike(given || slicer.caption || cache.name, names);
      own.set(one, { name, place: cache.place, element: writeView(slicer, name, cache) });
    }
    return own;
  });
  return { caches: [...caches.values()], views };
}

function unlike(name: string, taken: Set<string>): string {
  let found = name;
  for (let at = 1; taken.has(found.toLowerCase()); at++) found = `${name} ${at}`;
  taken.add(found.toLowerCase());
  return found;
}

// What it filters, if that is there.
function filterOf(workbook: Workbook, items: SlicerItems): { readonly place: SlicerPlace; readonly field: string; readonly sliced?: Sliced } | undefined {
  if (items.from === 'table') {
    const column = workbook.sheets.flatMap(({ tables = [] }) => tables).find(({ id }) => id === items.table)?.columns[items.column];
    return column && { place: 'table', field: column.name };
  }
  if (items.from === 'pivot' && items.cube !== undefined) return { place: 'slicer', field: '' };
  const sliced = slicedOf(workbook, items);
  return sliced && { place: items.from === 'dates' ? 'timeline' : 'slicer', field: sliced.field.name, sliced };
}

const isSameFilter = (a: SlicerItems, b: SlicerItems): boolean => (a.from === 'table' ? b.from === 'table' && a.table === b.table && a.column === b.column
  : b.from === a.from && a.field === b.field && (a.from !== 'pivot' || a.cube === (b as Items<'pivot'>).cube));

// ---- views ----

function writeView({ caption, columns, rowHeight, first, locked, items, ...slicer }: Slicer, name: string, cache: WrittenCache): XmlElement {
  const common = { name: escapeInline(name), cache: escapeInline(cache.name), caption: escapeInline(caption ?? name) }, look = writeFields(slicer, VIEW);
  if (items.from === 'dates') {
    const level = LEVELS.indexOf(items.level), hides = Object.fromEntries((items.hides ?? []).map((what) => [HIDES[what], '0']));
    return xml('x15:timeline', {
      ...common, ...(caption === undefined && { showHeader: '0' }), ...hides, level, selectionLevel: level,
      scrollPosition: timeOf(items.scroll ?? items.chosen?.start ?? items.start), ...look,
    });
  }
  const { level } = (items.from === 'pivot' && child(parseExtra(items.cube), 'x14:slicer')?.attributes) || {};
  return xml('x14:slicer', {
    ...common, startItem: first ? first * (columns ?? 1) : undefined, columnCount: columns, showCaption: caption === undefined ? '0' : undefined,
    level, ...look, lockedPosition: locked, rowHeight: rowHeight === undefined ? USUAL_ROW : fromEmu(rowHeight),
  });
}
const USUAL_ROW = 241_300;
const timeOf = (day: string): string => `${day}T00:00:00`;

// ---- caches ----

export interface CacheNumbers {
  readonly sheet: (id: string) => number | undefined;
  readonly table: (id: string) => number | undefined;
  readonly pivotCache: (key: string) => number; // that slicers know it by
}

export function writeSlicerCache({ name, items, sliced }: WrittenCache, workbook: Workbook, numbers: CacheNumbers): XmlElement {
  if (items.from === 'table') {
    const table = workbook.sheets.flatMap(({ tables = [] }) => tables).find(({ id }) => id === items.table)!;
    return cacheRoot(name, table.columns[items.column]!.name, undefined,
      [TABLE_CACHE, xml('x15:tableSlicerCache', { tableId: numbers.table(items.table), column: columnIds(table)[items.column], ...writeFields(items, ORDER) })],
      hidesEmpty(items));
  }
  if (items.from === 'pivot' && items.cube !== undefined) {
    const root = child(parseExtra(items.cube), 'x14:slicerCacheDefinition')!;
    return { ...root, attributes: { ...root.attributes, name: escapeInline(name) } };
  }
  const { key, tables, field } = sliced!;
  const pivots = tables.map(({ sheet, pivot }) => ({ tabId: numbers.sheet(workbook.sheets[sheet]!.id), name: escapeInline(pivot.name) }));
  if (items.from === 'dates') return writeDates(name, items, field.name, pivots, numbers.pivotCache(key), workbook);
  const list = itemsOf(items, sliced!);
  return cacheRoot(name, field.name, [
    pivots.length > 0 && xml('x14:pivotTables', null, pivots.map((one) => xml('x14:pivotTable', one))),
    xml('x14:data', null, xml('x14:tabular', { pivotCacheId: numbers.pivotCache(key), ...writeFields(items, ORDER), ...writeFields(items, GONE) },
      xml('x14:items', { count: list.length }, list.map(({ x, chosen, empty }) => xml('x14:i', { x, s: chosen, nd: empty }))))),
  ], hidesEmpty(items));
}

type Children = Parameters<typeof xml>[2];
const TABLE_CACHE = '{2F2917AC-EB37-4324-AD4E-5DD8C200BD13}', NO_DATA_HIDDEN = '{470722E0-AACD-4C17-9CDC-17EF765DBC7E}';
type Extension = readonly [uri: string, content: XmlElement];
const hidesEmpty = ({ noData }: Items<'table' | 'pivot'>): Extension | undefined =>
  (noData === 'hidden' ? [NO_DATA_HIDDEN, xml('x15:slicerCacheHideItemsWithNoData')] : undefined);

function cacheRoot(name: string, source: string, content: Children, ...extensions: (Extension | undefined)[]): XmlElement {
  const own = extensions.filter((one) => one !== undefined);
  return xml('x14:slicerCacheDefinition', { name: escapeInline(name), sourceName: escapeInline(source) }, content,
    own.length > 0 && xml('x14:extLst', null, own.map(([uri, element]) => xml('x:ext', { uri }, element))));
}

// All items of the field, in the order of the buttons; those that the slicer has not heard of yet come last. One at least has to be chosen.
function itemsOf({ list }: Items<'pivot'>, sliced: Sliced): { readonly x: number; readonly chosen?: true; readonly empty?: true }[] {
  const { items = [] } = sliced.field, places = new Map(items.map((item, i) => [itemKey(item), i])), isShown = shownBy(sliced);
  const known = list.flatMap(({ text, value = text, chosen = false, empty }) => {
    const x = places.get(itemKey(value));
    places.delete(itemKey(value));
    return x === undefined ? [] : [{ x, isOn: isShown?.(value) ?? chosen, empty }];
  });
  const all = [...known, ...[...places.values()].map((x) => ({ x, isOn: isShown?.(items[x]!) ?? true, empty: undefined }))], isAll = !all.some(({ isOn }) => isOn);
  return all.map(({ x, isOn, empty }) => ({ x, ...((isOn || isAll) && { chosen: true }), ...(empty && { empty }) }));
}

function writeDates(
  name: string, items: Items<'dates'>, field: string, pivots: readonly { readonly tabId: number | undefined; readonly name: string }[], pivotCacheId: number, workbook: Workbook,
): XmlElement {
  const chosen = chosenDays(workbook, items);
  return xml('x15:timelineCacheDefinition', { name: escapeInline(name), sourceName: escapeInline(field) },
    pivots.length > 0 && xml('x15:pivotTables', null, pivots.map((one) => xml('x15:pivotTable', one))),
    xml('x15:state', { minimalRefreshVersion: 6, lastRefreshVersion: 6, pivotCacheId, filterType: chosen ? 'dateBetween' : 'unknown' },
      chosen && xml('x15:selection', { startDate: timeOf(chosen.start), endDate: timeOf(chosen.end) }),
      xml('x15:bounds', { startDate: timeOf(items.start), endDate: timeOf(items.end) })));
}

// ---- their drawings ----

const DRAWN: Readonly<Record<SlicerPlace, { readonly uri: string; readonly element: string; readonly needs: string; readonly words: string }>> = {
  slicer: { uri: 'http://schemas.microsoft.com/office/drawing/2010/slicer', element: 'sle:slicer', needs: 'a14', words: 'A slicer. Excel 2010 and later show it.' },
  table: { uri: 'http://schemas.microsoft.com/office/drawing/2010/slicer', element: 'sle:slicer', needs: 'sle15', words: 'A slicer of a table. Excel 2013 and later show it.' },
  timeline: { uri: 'http://schemas.microsoft.com/office/drawing/2012/timeslicer', element: 'tsle:timeslicer', needs: 'tsle', words: 'A timeline. Excel 2013 and later show it.' },
};

// What is drawn for one says its name, and has a box with a sentence for programs that do not know it.
export function drawingOf(drawing: Drawing, { name, place }: WrittenView): Drawing {
  const { uri, element } = DRAWN[place], instead: Shape = {
    type: 'shape', id: drawing.id, name: '', geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: 'FFFFFF' } },
    text: { blocks: [{ type: 'paragraph', props: {}, content: [{ text: DRAWN[place].words, props: {} }] }] },
  };
  return {
    ...(drawing.type === 'object' ? drawing : { type: 'object', id: drawing.id }), name, instead,
    extra: serialize(xml('xdr:graphicFrame', null, xml('a:graphic', null, xml('a:graphicData', { uri }, xml(element, { name: escapeInline(name) }))))),
  };
}
// Tables have the same element as pivot tables, but ask for a later program.
export const asNeeded = (written: XmlElement, { place }: WrittenView): XmlElement => ({
  ...written,
  children: written.children.map((node) => (isElement(node) && node.name === 'mc:Choice' ? { ...node, attributes: { ...node.attributes, Requires: DRAWN[place].needs } } : node)),
});
