// Slicers and timelines: what a press on one does to the table or the pivot tables that it filters, and how they are made,
// changed, connected and taken away. Those that filter the same column or field always say the same.
import { chain, type Edit, type Op, type Path } from '../../core/document/op.ts';
import { remove, type DrawingSelection } from '../../core/drawing/edit/index.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { defined, entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { thereIs } from '../../core/error.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import type { CellRange } from '../grid.ts';
import { geometryOf, rangeRect } from '../layout/geometry.ts';
import { BLANK, itemsOfTable, tableOf } from '../layout/slicers/buttons.ts';
import { pressedSlicer, type SlicerPress, withLevel } from '../layout/slicers/press.ts';
import type { AutoFilter, FilterColumn, PivotField, PivotTable, SheetTable, SlicedPivot, Slicer, SlicerItems, Workbook } from '../model.ts';
import { areasOf } from '../pivots/areas.ts';
import { dataOf, type PivotEditContext, pivotAt, type PivotProblem, refreshed, tablesOf } from '../pivots/edit.ts';
import { filterOf, isOfTimeline, settingsIn, shownBy, slicedOf, type Sliced, type SlicedItems, type SlicedTable, type TimelineItems } from '../pivots/sliced.ts';
import { slicersIn, type SlicerHere } from '../pivots/slicers.ts';
import { itemKey } from '../pivots/values.ts';
import { bounds, rangeName } from '../refs.ts';
import { editDrawings, insertDrawings } from './drawings.ts';
import { applyFilter } from './filter.ts';
import { select, selected, valuesOf, type EditContext, type SheetCommand, type SheetSelection } from './selection.ts';
import { tableAt } from './table-cells.ts';

// Why nothing was done: as for pivot tables, or because the sheet with the table is protected.
export type SlicerProblem = PivotProblem | 'protected';
export interface SlicerEdit<S> extends Edit<S> { readonly problem?: SlicerProblem }

// `also`: besides what is chosen, or no longer (Ctrl, or a slicer that is set to several). `upTo`: all from there on (Shift).
export type SlicerChoice = SlicerPress & { readonly how?: 'also' | 'upTo' };

type OfTable = Extract<SlicerItems, { readonly from: 'table' }>;
type OfPivots = Extract<SlicerItems, { readonly from: 'pivot' }>;

function slicerAt({ sheets }: Workbook, path: Path): SlicerHere {
  const sheet = path[1] as number, item = path[3] as number;
  return { sheet, item, slicer: thereIs(sheets[sheet]?.drawings?.[item]?.slicer, `slicer at ${path.join('/')}`) };
}
const pathOf = ({ sheet, item }: SlicerHere): Path => ['sheets', sheet, 'drawings', item, 'slicer'];

// All that filter the same.
function besides(workbook: Workbook, { slicer: { cache, items } }: SlicerHere): SlicerHere[] {
  const isSame = (other: SlicerItems): boolean => {
    if (other.from !== items.from) return false;
    if (other.from === 'table') return items.from === 'table' && other.table === items.table && other.column === items.column;
    return items.from !== 'table' && other.field === items.field && equal(other.pivots, items.pivots) && other.data === items.data;
  };
  return slicersIn(workbook).filter(({ slicer }) => isSame(slicer.items) || (cache !== undefined && slicer.cache === cache && slicer.items.from === items.from));
}

const isLocked = ({ protection }: Workbook['sheets'][number], what: 'autoFilter' | 'pivotTables'): boolean =>
  protection !== undefined && !protection.allowed.includes(what);

// ---- pressing one ----

// Does what a press on a slicer is for (`press` of a `sheetHit`), in one step: the filter, and the rows or the pivot tables. If it cannot be
// done, nothing is changed and `problem` says why.
export function setSlicer<S>(workbook: Workbook, selection: S, path: Path, press: SlicerChoice, context: PivotEditContext = {}): SlicerEdit<S> {
  const here = slicerAt(workbook, path), { slicer } = here, { items } = slicer;
  const command = press.does === 'level' ? undefined
    : press.does === 'scroll' ? { ops: [{ path: pathOf(here), set: pressedSlicer(slicer, press) }] }
    : items.from === 'table' ? filterTable(workbook, items, press, context)
    : filterPivots(workbook, here, items, press, context);
  return { ...command, ops: command?.ops ?? [], selection };
}

// Which are chosen after that. None or all: there is no filter.
function choose<T extends { readonly text: string; readonly chosen?: boolean }>(all: readonly T[], { does, how, ...press }: SlicerChoice): readonly T[] | undefined {
  const at = 'text' in press ? all.findIndex(({ text }) => text === press.text) : -1;
  if (does !== 'choose' || at < 0) return undefined;
  const first = all.findIndex(({ chosen }) => chosen), [from, to] = first < at ? [first, at] : [at, first];
  const now = all.filter(({ chosen }, i) => (how === 'also' ? (i === at) !== (chosen === true) : how === 'upTo' ? i >= from && i <= to : i === at));
  return now.length && now.length < all.length ? now : undefined;
}

type Result = Pick<SlicerEdit<unknown>, 'ops' | 'problem'>;
const NONE: Result = { ops: [] };

function filterTable(workbook: Workbook, items: OfTable, press: SlicerChoice, context: EditContext): Result {
  const here = tableOf(workbook, items.table);
  if (!here || here.table.header === false) return NONE;
  if (isLocked(workbook.sheets[here.sheet]!, 'autoFilter')) return { ops: [], problem: 'protected' };
  const { locale } = context, all = itemsOfTable(items, { workbook, sheet: here.sheet, cells: valuesOf(workbook, context), ...(locale && { locale }) })
    .map(({ text, chosen }) => ({ text: text || BLANK, chosen, isBlank: !text }));
  if (press.does === 'choose' && !all.some(({ text }) => text === press.text)) return NONE;
  const chosen = choose(all, press);
  const { table, item, range, data } = here, filter = table.filter ?? withoutButtons(table, { ...range, bottom: data.bottom });
  const { [items.column]: old, ...others } = filter.columns ?? {}, button = old?.hiddenButton === undefined ? {} : { hiddenButton: old.hiddenButton };
  const own: FilterColumn | undefined = chosen
    ? { type: 'values', values: chosen.filter(({ isBlank }) => !isBlank).map(({ text }) => text), ...(chosen.some(({ isBlank }) => isBlank) && { blanks: true }), ...button }
    : old?.hiddenButton === undefined ? undefined : { type: 'none', ...button };
  const { ops } = applyFilter(
    workbook, select(here.sheet, range), { path: ['sheets', here.sheet, 'tables', item, 'filter'], filter, range: { ...range, bottom: data.bottom } },
    { ...others, ...(own && { [items.column]: own }) }, context,
  );
  return { ops };
}

// A table can be filtered without having buttons for that.
const withoutButtons = ({ columns }: SheetTable, range: CellRange): AutoFilter =>
  ({ range: rangeName(range), columns: Object.fromEntries(columns.map((_, i) => [i, { type: 'none', hiddenButton: true }])) });

function filterPivots(workbook: Workbook, here: SlicerHere, items: SlicedItems, press: SlicerChoice, context: PivotEditContext): Result {
  const sliced = slicedOf(workbook, items), all = besides(workbook, here);
  if (items.from === 'pivot' && items.cube !== undefined) return { ops: [], problem: 'source' };
  if (!sliced?.tables.length) return NONE;
  const change = items.from === 'dates' ? periodChange(workbook, items, press) : itemsChange(items, sliced, press);
  if (!change) return NONE;
  const own = items.from === 'dates' ? all.map((one): Op => ({ path: pathOf(one), set: pressedSlicer(one.slicer, change.press) })) : [];
  return worked(workbook, sliced, [...own, ...sliced.tables.flatMap((table) => setField(table, sliced.field.name, change.field))], context);
}

function worked(workbook: Workbook, { key, tables }: Sliced, ops: readonly Op[], context: PivotEditContext): Result {
  if (tables.some(({ sheet }) => isLocked(workbook.sheets[sheet]!, 'pivotTables'))) return { ops: [], problem: 'protected' };
  let problem: PivotProblem | undefined;
  const { ops: made } = chain(workbook, select(tables[0]?.sheet ?? 0, 'A1'), (_, selection) => ({ ops, selection }), (now, selection) => {
    const result = refreshed(now, selection, [key], context);
    ({ problem } = result);
    return result;
  });
  return problem === undefined ? { ops: made } : { ops: [], problem };
}

type FieldChange = (old: PivotField) => PivotField;
const setField = ({ sheet, item, pivot: { fields } }: SlicedTable, name: string, change: FieldChange): Op[] => {
  const old = entryOf(fields, name), now = change(old ?? {}), path: Path = ['sheets', sheet, 'pivots', item, 'fields'];
  return equal(old, now) ? [] : [fields ? { path: [...path, name], set: now } : { path, set: { [name]: now } }];
};

function itemsChange({ list }: OfPivots, sliced: Sliced, press: SlicerChoice): { readonly field: FieldChange; readonly press: SlicerPress } | undefined {
  const isShown = shownBy(sliced), all = list.map(({ text, value = text }) => ({ text, value, chosen: isShown?.(value) ?? true }));
  if (press.does === 'choose' && !all.some(({ text }) => text === press.text)) return undefined;
  const chosen = choose(all, press), shown = chosen && new Set(chosen.map(({ value }) => itemKey(value)));
  const hidden = shown ? all.flatMap(({ value }) => (shown.has(itemKey(value)) ? [] : [value])) : [];
  return { press, field: ({ selected: _, hidden: _hidden, ...rest }) => ({ ...rest, sliced: true, ...(hidden.length && { hidden }) }) };
}

function periodChange({ calculation: { date1904 } }: Workbook, { chosen }: TimelineItems, press: SlicerChoice): { readonly field: FieldChange; readonly press: SlicerPress } | undefined {
  if (press.does !== 'dates' && press.does !== 'clear') return undefined;
  const days = press.does === 'clear' ? undefined
    : press.how === undefined || !chosen ? { start: press.start, end: press.end }
    : { start: press.start < chosen.start ? press.start : chosen.start, end: press.end > chosen.end ? press.end : chosen.end };
  const field = ({ filters = [], ...rest }: PivotField): PivotField => {
    const now = [...filters.filter((filter) => !isOfTimeline(filter)), ...(days ? [filterOf(days, date1904)] : [])];
    return { ...rest, ...(now.length && { filters: now }) };
  };
  return { field, press: days ? { does: 'dates', ...days } : { does: 'clear' } };
}

// ---- making them ----

export interface SlicerField {
  readonly name: string;
  readonly isDate: boolean;                // a timeline can filter by it
  readonly isSliced: boolean;
}

// By what the table or the pivot table of the active cell can be filtered; undefined if it is in none.
export function slicerFields(workbook: Workbook, selection: SheetSelection, context: PivotEditContext = {}): readonly SlicerField[] | undefined {
  const { sheet, active } = selected(workbook, selection), pivot = pivotAt(workbook, selection), all = slicersIn(workbook).map(({ slicer: { items } }) => items);
  if (pivot) {
    const { key = '', cache } = cacheOf(workbook, pivot.pivot), data = cache && dataOf(workbook, cache, context);
    const isDate = new Map(data?.columns.map(({ name, dates }) => [name, dates === true])), sheetId = workbook.sheets[pivot.sheet]!.id;
    const isSliced = (name: string): boolean => all.some((items) =>
      items.from !== 'table' && items.field === name && slicedOf(workbook, items)?.key === key && items.pivots?.some((one) => one.sheet === sheetId && one.name === pivot.pivot.name) === true);
    return cache?.fields.filter(({ formula }) => formula === undefined)
      .map(({ name, group }) => ({ name, isDate: isDate.get(name) === true && !group, isSliced: isSliced(name) }));
  }
  const table = tableAt(sheet, active)?.table;
  return !table || table.header === false ? undefined : table.columns.map(({ name }, column) =>
    ({ name, isDate: false, isSliced: all.some((items) => items.from === 'table' && items.table === table.id && items.column === column) }));
}
function cacheOf({ pivotCaches }: Workbook, { cache: key }: PivotTable) {
  const cache = key === undefined ? undefined : entryOf(pivotCaches, key);
  return cache && key !== undefined ? { key, cache } : {};
}

type Made = SlicerEdit<DrawingSelection>;
export interface SlicerContext extends PivotEditContext { readonly fonts: Fonts }
const SIZES = { slicer: { width: 144, height: 198.75 }, timeline: { width: 262.5, height: 108 } } as const, GAP = 9;

// One slicer for each of these columns, or fields of the pivot table, beside it.
export function insertSlicers(workbook: Workbook, selection: SheetSelection, names: readonly string[], context: SlicerContext): Made {
  const { index, sheet, active } = selected(workbook, selection), here = pivotAt(workbook, selection), table = here ? undefined : tableAt(sheet, active);
  if (here) return ofPivot(workbook, index, here.pivot, names, 'slicer', context);
  if (!table || table.table.header === false) return NOTHING;
  const slicers = names.flatMap((name): Slicer[] => {
    const column = table.table.columns.findIndex((one) => one.name === name);
    return column < 0 ? [] : [{ caption: name, rowHeight: 19, items: { from: 'table', table: table.table.id, column } }];
  });
  return placed(workbook, index, table.range, slicers, 'slicer', context);
}
const NOTHING: Made = { ops: [], selection: { drawings: [] } };

// Timelines for fields with dates of the pivot table that the active cell is in.
export function insertTimelines(workbook: Workbook, selection: SheetSelection, names: readonly string[], context: SlicerContext): Made {
  const dated = new Set(slicerFields(workbook, selection, context)?.filter(({ isDate }) => isDate).map(({ name }) => name)), here = pivotAt(workbook, selection);
  return here ? ofPivot(workbook, here.sheet, here.pivot, names.filter((name) => dated.has(name)), 'timeline', context) : NOTHING;
}

function ofPivot(workbook: Workbook, index: number, pivot: PivotTable, names: readonly string[], kind: keyof typeof SIZES, context: SlicerContext): Made {
  const { key, cache } = cacheOf(workbook, pivot), pivots = [{ sheet: workbook.sheets[index]!.id, name: pivot.name }];
  const slicers = names.filter((name) => cache?.fields.some((field) => field.name === name && field.formula === undefined)).map((field): Slicer => ({
    caption: field,
    ...(kind === 'timeline'
      ? { items: { from: 'dates', field, pivots, level: 'months', start: '1900-01-01', end: '1901-01-01' } } // it finds out from the data
      : { rowHeight: 19, items: { from: 'pivot', field, pivots, list: [] } }),
  }));
  if (!slicers.length || key === undefined) return NOTHING;
  if (isLocked(workbook.sheets[index]!, 'pivotTables')) return { ...NOTHING, problem: 'protected' };
  let problem: PivotProblem | undefined;
  const made = chain<Workbook, DrawingSelection>(workbook, NOTHING.selection,
    () => placed(workbook, index, bounds(areasOf(pivot))!, slicers, kind, context),
    (now, selection) => {
      const sliced = slicers.flatMap(({ items }) => (items.from === 'pivot' ? slicedOf(now, items) ?? [] : []));
      return { ops: sliced.flatMap(({ tables, field: { name } }) => tables.flatMap((table) => setField(table, name, (old) => ({ ...old, sliced: true })))), selection };
    },
    (now, selection) => {
      const result = refreshed(now, select(index, 'A1'), [key], context);
      ({ problem } = result);
      return { ops: result.ops, selection };
    });
  return problem === undefined ? made : { ...NOTHING, problem };
}

// Beside each other, to the right of the cells.
function placed(workbook: Workbook, index: number, range: CellRange, slicers: readonly Slicer[], kind: keyof typeof SIZES, { fonts }: SlicerContext): Edit<DrawingSelection> {
  if (!slicers.length) return NOTHING;
  const sheet = workbook.sheets[index]!, { x, y, width } = rangeRect(geometryOf(workbook, sheet, fonts), range), size = SIZES[kind], step = size.width + GAP;
  const drawings = slicers.map((_, i): Drawing =>
    ({ type: 'object', id: '', frame: { x: sheet.view?.rtl ? x - (i + 1) * step - GAP : x + width + 2 * GAP + i * step, y, ...size } }));
  const taken = new Set(workbook.sheets.flatMap(({ drawings = [] }) => drawings.flatMap(({ drawing: { name }, slicer }) => (slicer && name ? [name.toLowerCase()] : []))));
  const nameOf = (wanted: string): string => {
    let name = wanted;
    for (let i = 1; taken.has(name.toLowerCase()); i++) name = `${wanted} ${i}`;
    taken.add(name.toLowerCase());
    return name;
  };
  return chain<Workbook, DrawingSelection>(workbook, NOTHING.selection,
    () => insertDrawings(workbook, index, drawings, fonts),
    (_, selection) => ({
      ops: selection.drawings.flatMap(({ path }, i): Op[] =>
        [{ path: [...path, 'name'], set: nameOf(slicers[i]!.caption ?? '') }, { path: [...path.slice(0, 4), 'slicer'], set: slicers[i]! }]),
      selection,
    }));
}

// ---- changing them ----

type Look = 'caption' | 'style' | 'columns' | 'rowHeight' | 'locked';
type Order = 'descending' | 'listOrder' | 'noData' | 'gone';
export type SlicerChange =
  & { readonly [K in Look]?: Slicer[K] | null }
  & { readonly [K in Order]?: OfPivots[K] | null }
  & { readonly level?: TimelineItems['level']; readonly hides?: TimelineItems['hides'] | null };

// Only what is given changes, and null takes it away. In which order the buttons are is the same for all that filter the same.
export function changeSlicer<S>(workbook: Workbook, selection: S, path: Path, change: SlicerChange, context: PivotEditContext = {}): SlicerEdit<S> {
  const here = slicerAt(workbook, path), { caption, style, columns, rowHeight, locked, level, hides, ...order } = change;
  const given = <T extends object>(some: T): object => Object.fromEntries(Object.entries(some).filter(([, value]) => value !== undefined).map(([key, value]) => [key, value ?? undefined]));
  const changed = (one: SlicerHere): Slicer => {
    const { slicer } = one, isHere = one.sheet === here.sheet && one.item === here.item, { items } = slicer;
    const own = isHere && level ? withLevel(slicer, level) : slicer;
    const now = items.from === 'dates' ? { ...own.items, ...(isHere && given({ hides })) } : { ...items, ...given(items.from === 'table' ? { ...order, gone: undefined } : order) };
    return defined({ ...own, ...(isHere && given({ caption, style, columns, rowHeight, locked })), items: defined(now) as SlicerItems });
  };
  const ops = besides(workbook, here).flatMap((one): Op[] => {
    const now = changed(one);
    return equal(now, one.slicer) ? [] : [{ path: pathOf(one), set: now }];
  });
  const { items } = here.slicer, sliced = items.from === 'pivot' && ops.length && Object.keys(given(order)).length ? slicedOf(workbook, items) : undefined;
  return { ...(sliced?.tables.length ? worked(workbook, sliced, ops, context) : { ops }), selection };
}

// ---- pivot tables that share one ----

export interface Connection extends SlicedPivot { readonly isConnected: boolean }

// The pivot tables that a slicer filters or could filter: all of the same data.
export function connectionsOf(workbook: Workbook, path: Path): readonly Connection[] {
  const { slicer: { items } } = slicerAt(workbook, path), sliced = items.from === 'table' ? undefined : slicedOf(workbook, items);
  return sliced ? tablesOf(workbook, sliced.key).map(({ sheet, item, pivot: { name } }) =>
    ({ sheet: workbook.sheets[sheet]!.id, name, isConnected: sliced.tables.some((table) => table.sheet === sheet && table.item === item) })) : [];
}

// Filters just these. Those that are new to it take over what is chosen; the others show again what is in none of their lists.
export function connectSlicer<S>(workbook: Workbook, selection: S, path: Path, pivots: readonly SlicedPivot[], context: PivotEditContext = {}): SlicerEdit<S> {
  const here = slicerAt(workbook, path), { items } = here.slicer, sliced = items.from === 'table' ? undefined : slicedOf(workbook, items);
  if (items.from === 'table' || !sliced) return { ops: [], selection };
  const known = connectionsOf(workbook, path).filter((one) => pivots.some(({ sheet, name }) => one.sheet === sheet && one.name === name));
  const { data: _, pivots: _pivots, ...rest } = items, now = { ...rest, ...(known.length ? { pivots: known.map(({ sheet, name }) => ({ sheet, name })) } : { data: sliced.key }) };
  const { name } = sliced.field, [first] = sliced.tables, model = first && settingsIn(first, name), days = model?.filters?.filter(isOfTimeline) ?? [];
  const isNew = ({ sheet, item }: SlicedTable): boolean => !sliced.tables.some((table) => table.sheet === sheet && table.item === item);
  const take = ({ hidden: _hidden, selected: _selected, filters = [], ...own }: PivotField): PivotField => (items.from === 'dates'
    ? defined({ ...own, hidden: _hidden, selected: _selected, filters: [...filters.filter((filter) => !isOfTimeline(filter)), ...days] })
    : defined({ ...own, filters: filters.length ? filters : undefined, sliced: true, hidden: model?.hidden, selected: model?.selected }));
  const ops = [
    ...besides(workbook, here).map((one): Op => ({ path: [...pathOf(one), 'items'], set: { ...one.slicer.items, pivots: undefined, data: undefined, ...now } })),
    ...(slicedOf(workbook, { ...items, ...now })?.tables ?? []).filter(isNew).flatMap((table) => setField(table, name, take)),
  ];
  return { ...worked(workbook, sliced, ops, context), selection };
}

// ---- taking them away ----

// Takes drawings away, slicers or not. A table stays as it was filtered; what a pivot table does not show by itself is shown again.
export function removeSlicers(workbook: Workbook, index: number, selection: DrawingSelection, context: SlicerContext): Edit<DrawingSelection> {
  const { drawings = [] } = workbook.sheets[index]!, keys = new Set(selection.drawings.flatMap(({ path }) => {
    const items = drawings[path[3] as number]?.slicer?.items;
    return (items && items.from !== 'table' && slicedOf(workbook, items)?.key) || [];
  }));
  return chain<Workbook, DrawingSelection>(workbook, selection,
    () => editDrawings(workbook, index, selection, context.fonts, (page, chosen) => remove(page, chosen)),
    (now, after) => ({ ops: refreshed(now, select(index, 'A1'), [...keys], context, true).ops, selection: after }));
}
