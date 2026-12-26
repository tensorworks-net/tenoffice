// What the commands on charts share. A chart is named by the path of the drawing that holds it, and what is selected in
// it by what `hitTest` says is there: `{ path: ['slides', 0, 'shapes', 2], element: { element: 'series', series: 1 } }`.
import type { Edit, Path } from '../../document/op.ts';
import { Draft } from '../../drawing/edit/draft.ts';
import type { ChartFrame, ObjectFrame } from '../../drawing/model.ts';
import { countOf as categoriesOf } from '../filter.ts';
import type { Chart, Series } from '../model.ts';
import { isNewer, type ChartElement } from '../paint/elements.ts';
import { pathOf } from './elements.ts';

export type ChartPart = ChartElement | { readonly element: 'labels'; readonly series: number }; // all labels of a series, which nothing is drawn for
export interface ChartSelection {
  readonly path: Path;
  readonly element?: ChartPart;                     // absent: all of the chart
}

export type Change<T> = { readonly [K in keyof T]?: T[K] | null }; // null takes it away: it is automatic again

export function chartIn(document: unknown, { path }: ChartSelection): Chart | undefined {
  const drawing = new Draft(document).get<ChartFrame | ObjectFrame>(path);
  return drawing?.type === 'chart' || drawing?.type === 'object' ? drawing.chart : undefined; // an embedded object may show one
}

// Runs a command on the selected chart. `at` leads to the chart. What it gives is selected afterwards, or else
// what was, as long as it is there.
export function onChart(document: unknown, selection: ChartSelection, command: (draft: Draft<unknown>, at: Path, chart: Chart) => ChartPart | undefined | void): Edit<ChartSelection> {
  const chart = chartIn(document, selection), draft = new Draft(document);
  const element = chart && command(draft, [...selection.path, 'chart'], chart);
  const part = element ?? selection.element, now = draft.get<Chart>([...selection.path, 'chart']);
  return { ops: draft.ops, selection: { path: selection.path, ...(part && now && pathOf(now, part) && { element: part }) } };
}

export const orNothing = (change: object): object => Object.fromEntries(Object.entries(change).map(([key, value]) => [key, value ?? undefined]));

// The chart's values come from the cells of the document it is in, not from a table of its own.
export const isFromCells = ({ workbook, series }: Chart): boolean => !workbook && series.some(({ name, categories, values }) => [name, categories, values].some((data) => data?.formula !== undefined));

// To be called when the chart's own data have changed: what is in the workbook beside it is older then, and there may be fewer categories.
export function touched(draft: Draft<unknown>, at: Path): void {
  const { hiddenCategories } = draft.get<Chart>(at)!;
  if (hiddenCategories) setHidden(draft, at, hiddenCategories);
  if (!isFromCells(draft.get<Chart>(at)!)) draft.set([...at, 'workbook', 'edited'], true);
}

// Which categories are hidden: of those that there are, and never all.
export function setHidden(draft: Draft<unknown>, at: Path, which: readonly number[]): void {
  const chart = draft.get<Chart>(at)!, count = categoriesOf(chart), kept = chart.plots.some(isNewer) ? [] : which.filter((index) => index < count).toSorted((a, b) => a - b);
  draft.set([...at, 'hiddenCategories'], kept.length && kept.length < count ? kept : undefined);
}

// The series that a command is about: the selected one, or all.
export const chosen = ({ series }: Chart, element: ChartPart | undefined): number[] =>
  (element && 'series' in element ? (series[element.series] ? [element.series] : []) : [...series.keys()]);

// Numbers for new series: those after the others, unless somebody gave one a number far from all of them.
export function newIndices(series: readonly Series[], count = 1): number[] {
  const taken = new Set(series.map(({ index }) => index)), next = series.reduce((most, { index }) => Math.max(most, index), -1) + 1, free: number[] = [];
  for (let index = next + count > 1000 ? 0 : next; free.length < count; index++) if (!taken.has(index)) free.push(index);
  return free;
}

export { renumbered } from '../filter.ts';
