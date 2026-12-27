// Pivot tables as commands: making one, changing what is in it, and refreshing it from its data. All tables of the same data
// are refreshed together, as they share its fields.
import { chain, type Op } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { parseXml } from '../../core/package/xml.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import {
  type EditContext, isIn, nothing, select, selected, type SheetCommand, type SheetSelection, valuesOf,
} from '../edit/selection.ts';
import { autofit } from '../edit/sizes.ts';
import { toSerial } from '../formula/dates.ts';
import type { PivotCache, PivotTable, Sheet, Workbook } from '../model.ts';
import { cellName, parseRange, rangeName } from '../refs.ts';
import { recordsReader } from '../xlsx/pivots.ts';
import { calculateWith } from './calculated.ts';
import { type PivotWords, wordsOf } from './cells.ts';
import { areasOf } from './areas.ts';
import type { PivotContext } from './compute.ts';
import { isNumericIn, makePivot, type NewPivot } from './create.ts';
import { describePivot } from './describe.ts';
import { type NewPlace, opsInto, type PivotProblem, problemOf } from './into-sheet.ts';
import { refreshCache, refreshPivot as refreshTable } from './refresh.ts';
import { readRecords, readSource, sourcePlace, type PivotData, type SourcePlace } from './source.ts';
import { renamedIn, renewSlicers, slicersOf, withoutGone } from './slicers.ts';
import { PivotTooLarge } from './tree.ts';

export type { PivotProblem } from './into-sheet.ts';
export interface PivotCommand extends SheetCommand { readonly problem?: PivotProblem }
export interface PivotEditContext extends EditContext {
  readonly words?: PivotWords;             // for what a table does not say yet, as 'Grand Total' in the reader's language
}

export interface PivotHere {
  readonly sheet: number;
  readonly item: number;                   // in the sheet's list
  readonly pivot: PivotTable;
}
// The pivot table that a cell is in, with the filters above it.
export function pivotAt(workbook: Workbook, selection: SheetSelection): PivotHere | undefined {
  const { index, sheet, active: { row, column } } = selected(workbook, selection);
  const item = (sheet.pivots ?? []).findIndex((pivot) => areasOf(pivot).some((area) => isIn(area, row, column)));
  return item < 0 ? undefined : { sheet: index, item, pivot: sheet.pivots![item]! };
}

// Works out the pivot table that is selected from its data as it is now, with all others of the same data. Formulas of
// calculated fields may need functions that are not loaded: then `context.calculation.load()` says so, and it is to be
// done again.
export function refreshPivot(workbook: Workbook, selection: SheetSelection, context: PivotEditContext = {}): PivotCommand {
  const key = pivotAt(workbook, selection)?.pivot.cache;
  return key === undefined ? nothing(selection) : refreshed(workbook, selection, [key], context);
}

// All pivot tables of the workbook. Those whose data is somewhere else stay as they are.
export const refreshAllPivots = (workbook: Workbook, selection: SheetSelection, context: PivotEditContext = {}): PivotCommand =>
  refreshed(workbook, selection, Object.keys(workbook.pivotCaches ?? {}), context, true);

export function refreshed(
  workbook: Workbook, selection: SheetSelection, keys: readonly string[], context: PivotEditContext,
  isLenient = false,
): PivotCommand {
  let problem: PivotProblem | undefined;
  const command = chain(
    workbook, selection,
    ...keys.map((key) => (now: Workbook, where: SheetSelection): SheetCommand => {
      if (problem !== undefined) return nothing(where);
      const result = refreshData(now, where, key, context);
      if (!isLenient) problem = result.problem;
      return result;
    }),
  );
  return problem === undefined ? command : { ...nothing(selection), problem };
}

// ---- making and changing them ----

// Puts a new pivot table at the active cell; filters above it need rows of their own, and move it down if there are none.
export function createPivot(
  workbook: Workbook, selection: SheetSelection, wanted: NewPivot,
  context: PivotEditContext = {},
): PivotCommand {
  const {
      index, sheet,
      active: { row, column },
    } = selected(workbook, selection),
    place = placeOf(workbook, wanted.source, context, index);
  if (!place) return { ...nothing(selection), problem: 'source' };
  const isTaken = [...(sheet.tables ?? []).map(({ range }) => range), ...(sheet.merges ?? [])].some((range) => isIn(parseRange(range)!, row, column));
  if (isTaken || sheet.grid.cell(row, column)?.value !== undefined || pivotAt(workbook, selection))
    return { ...nothing(selection), problem: 'occupied' };
  const { key, cache, fields, pivot } = makePivot(workbook, wanted, place, () => read(workbook, place, context)),
    { pivotCaches: caches } = workbook,
    set = { ...cache, fields };
  return worked(workbook, selection, key, context, [
    ...(caches && equal(fields, entryOf(caches, key)?.fields)
      ? []
      : [caches ? { path: ['pivotCaches', key], set } : { path: ['pivotCaches'], set: { [key]: set } }]),
    ...addPivot(index, sheet, { ...pivot, range: cellName(row, column) }),
  ]);
}

// Changes the pivot table that is selected: of each list that is given all is said anew, everything else stays. A field that
// is named alone keeps its settings.
export function changePivot(
  workbook: Workbook, selection: SheetSelection,
  change: Partial<Omit<NewPivot, 'source'>>,
  context: PivotEditContext = {},
): PivotCommand {
  const here = pivotAt(workbook, selection),
    key = here?.pivot.cache,
    cache = key === undefined ? undefined : entryOf(workbook.pivotCaches ?? {}, key);
  if (!here || !cache || key === undefined) return nothing(selection);
  const { range, ...old } = here.pivot, place = placeOf(workbook, cache.source, context);
  const { fields, pivot } = describePivot(
    cache.fields,
    change, old,
    place ? isNumericIn(() => read(workbook, place, context)) : () => true,
    workbook.calculation.date1904,
  );
  const ops = [
    ...changedKeys(['pivotCaches', key], cache, { ...cache, fields }),
    ...setPivot(here.sheet, here.item, here.pivot, { ...pivot, range }),
    ...(pivot.name === here.pivot.name ? [] : renamedIn(workbook, workbook.sheets[here.sheet]!.id, here.pivot.name, pivot.name)),
  ];
  return worked(workbook, selection, key, context, ops, { ...here, words: wordsIn(workbook, here, cache, context) });
}

// What someone has done to a table, and what comes of it, as one step.
function worked(
  workbook: Workbook, selection: SheetSelection, key: string, context: PivotEditContext, ops: readonly Op[],
  changed?: ChangedPivot,
): PivotCommand {
  let problem: PivotProblem | undefined;
  const command = chain(
    workbook, selection,
    () => ({ ops, selection }),
    (now, where) => {
      const result = refreshData(now, where, key, context, changed);
      problem = result.problem;
      return result;
    },
  );
  return problem === undefined ? command : { ...nothing(selection), problem };
}

// The words that a table had before its fields changed, for its cells are still those of before.
interface ChangedPivot extends PivotHere { readonly words: PivotWords }

function wordsIn(workbook: Workbook, { sheet, pivot }: PivotHere, { fields }: PivotCache, { words, locale }: PivotEditContext): PivotWords {
  const { grid } = workbook.sheets[sheet]!, { top, left } = parseRange(pivot.range) ?? { top: 0, left: 0 };
  const textAt = (row: number, column: number): string | undefined => {
    const value = grid.cell(top + row, left + column)?.value;
    return typeof value === 'string' ? value : undefined;
  };
  return wordsOf(pivot, fields, textAt, words, { date1904: workbook.calculation.date1904 === true, ...(locale && { locale }) });
}

const addPivot = (index: number, { pivots }: Sheet, pivot: PivotTable): Op[] => [
  pivots
    ? { path: ['sheets', index, 'pivots'], at: pivots.length, remove: 0, insert: [pivot] }
    : { path: ['sheets', index, 'pivots'], set: [pivot] },
];

// ---- one cache and its tables ----

function unlessTooLarge<T>(make: () => T): T | undefined {
  try {
    return make();
  } catch (error) {
    if (error instanceof PivotTooLarge) return undefined;
    throw error;
  }
}

function refreshData(
  workbook: Workbook, selection: SheetSelection, key: string, context: PivotEditContext,
  changed?: ChangedPivot,
): PivotCommand {
  const cache = entryOf(workbook.pivotCaches ?? {}, key),
    here = tablesOf(workbook, key),
    slicers = slicersOf(workbook, key),
    { calculation, locale, now = new Date() } = context,
    { date1904 = false } = workbook.calculation;
  if (!cache || !here.length) return nothing(selection);
  const data = dataOf(workbook, cache, context);
  if (!data) return { ...nothing(selection), problem: 'source' };
  const about: PivotContext = {
    date1904,
    today: toSerial(now.getFullYear(), now.getMonth() + 1, now.getDate(), date1904),
    ...(locale && { locale }),
    ...(calculation && { calculate: calculateWith(calculation) }),
  };
  const needed = new Set([
    ...here.flatMap(({ pivot: { rowFields = [], columnFields = [], pageFields = [] } }) => [
      ...rowFields,
      ...columnFields,
      ...pageFields,
    ]),
    ...slicers.map(({ sliced: { place } }) => place),
  ]);
  const next = refreshCache(cache, data, needed, about), ops: Op[] = [], made: NewPlace[] = [];
  for (const one of here) {
    const range = parseRange(one.pivot.range) ?? { top: 0, left: 0, bottom: 0, right: 0 },
      isChanged = one.sheet === changed?.sheet && one.item === changed.item,
      words = isChanged ? changed.words : wordsIn(workbook, one, cache, context);
    const filtered = slicers.flatMap(({ sliced: { field, tables } }) => (tables.some(({ pivot }) => pivot === one.pivot) ? [field.name] : []));
    const result = unlessTooLarge(() => refreshTable(withoutGone(one.pivot, cache, new Set(filtered)), cache, next, data, words, about));
    if (!result) return { ...nothing(selection), problem: 'size' };
    const { pivot, shape, cells } = result;
    if (!shape.rows || !shape.columns) return { ...nothing(selection), problem: 'empty' };
    // Its corner stays where it is, unless there is no room for the filters above.
    const top = Math.max(range.top, shape.pages ? shape.pages.rows + 1 : 0);
    const place = { top, left: range.left, bottom: top + shape.rows - 1, right: range.left + shape.columns - 1 };
    made.push({ ...one, old: one.pivot, pivot: { ...pivot, range: rangeName(place) }, cells, range, place });
  }
  const problem = problemOf(workbook, made);
  if (problem) return { ...nothing(selection), problem };
  for (const [index, tables] of Map.groupBy(made, ({ sheet }) => sheet))
    ops.push(...opsInto(workbook.sheets[index]!, index, tables, cache.fields, next.cache.fields));
  for (const { sheet, item, old, pivot } of made) ops.push(...setPivot(sheet, item, old, pivot));
  if (!equal(next.cache, cache)) ops.push(...changedKeys(['pivotCaches', key], cache, next.cache));
  const done = context.fonts && ops.length ? fitted(workbook, selection, ops, made, { ...context, fonts: context.fonts }) : { ops, selection };
  return slicers.length
    ? chain(workbook, selection, () => done, (now, where) => ({ ops: renewSlicers(now, key, data, about), selection: where }))
    : done;
}

// Columns as wide as what is in them now, for the tables that want that.
function fitted(
  workbook: Workbook, selection: SheetSelection, ops: readonly Op[], made: readonly NewPlace[],
  context: PivotEditContext & { readonly fonts: Fonts },
): PivotCommand {
  const wide = made.filter(({ pivot }) => pivot.options?.fitsColumns);
  const { calculation: _, ...measuring } = context; // it has the results of before, and these cells hold their values themselves
  return chain(
    workbook, selection,
    () => ({ ops, selection }),
    ...wide.map(({ sheet, pivot }) => (now: Workbook) => ({
      ...autofit(now, select(sheet, areasOf(pivot)), 'columns', measuring),
      selection,
    })),
  );
}

export function tablesOf(workbook: Workbook, key: string): PivotHere[] {
  return workbook.sheets.flatMap(({ pivots = [] }, sheet) =>
    pivots.flatMap((pivot, item) => (pivot.cache === key ? [{ sheet, item, pivot }] : [])),
  );
}

// From the cells it is in, or else the records that the file has. Where no column has a name there is no data any more.
export function dataOf(workbook: Workbook, cache: PivotCache, context: PivotEditContext): PivotData | undefined {
  const place = placeOf(workbook, cache.source, context);
  if (place) return hasNames(workbook, place) ? read(workbook, place, context) : undefined;
  return cache.records === undefined || cache.xml === undefined
    ? undefined
    : readRecords(cache, recordsReader(parseXml(cache.xml), workbook.calculation.date1904));
}

function hasNames({ sheets }: Workbook, { sheet, range, names: given }: SourcePlace): boolean {
  if (given) return true;
  const names = sheets[sheet]!.grid.cells({ ...range, bottom: range.top });
  return [...names].some(([, , { value, formula }]) => value !== undefined || formula !== undefined);
}

function read(workbook: Workbook, place: SourcePlace, context: EditContext): PivotData {
  const values = valuesOf(workbook, context);
  return readSource(workbook, place, (sheet, row, column) => values.value(sheet, row, column));
}

// Names may stand for a formula that finds the range, as =OFFSET(Data!A1,0,0,COUNTA(Data!A:A),5).
export function placeOf(
  workbook: Workbook, source: string | undefined,
  { calculation }: EditContext,
  home = 0,
): SourcePlace | undefined {
  const place = sourcePlace(workbook, source, home),
    [area, ...more] =
      place || source === undefined ? [] : (calculation?.areasOf(source, { sheet: home, row: 0, column: 0 }) ?? []);
  return place ?? (area && !more.length ? { sheet: area.sheet, range: area } : undefined);
}

// ---- the table and its cache ----

// Only what has changed, each list as a whole, so that what others do to the rest at the same time stays.
const setPivot = (sheet: number, item: number, old: PivotTable, now: PivotTable): Op[] =>
  changedKeys(['sheets', sheet, 'pivots', item], old, now);

function changedKeys<T extends object>(path: Op['path'], old: T, now: T): Op[] {
  const keys = new Set([...Object.keys(old), ...Object.keys(now)]) as Set<keyof T & string>;
  return [...keys].filter((key) => !equal(old[key], now[key])).map((key) => ({ path: [...path, key], set: now[key] }));
}
