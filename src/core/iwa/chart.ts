// Charts of Pages, Numbers and Keynote. A chart has the values that it shows with it, so it can be read without the table they are from;
// in Numbers there are also formulas that say where that is. Kinds that only Apple has, such as those with a slider, become the closest.
import { createChart, solid, type ChartKind } from '../chart/create.ts';
import type { ChartSource } from '../chart/cells.ts';
import type { Axis, Chart, ChartData, DataPoint, Series } from '../chart/model.ts';
import type { Fill } from '../drawing/model.ts';
import { richText } from '../text/text.ts';
import type { IwaPackage } from './archive.ts';
import type { Message } from './message.ts';
import { fillOf, type MediaOf } from './style.ts';

export const CHART = 5021;
const BODY = 10000;                        // in an extension of what is drawn, as everything about charts
const KINDS: Readonly<Record<number, ChartKind>> = {
  1: 'column', 2: 'bar', 3: 'lineMarkers', 4: 'area', 5: 'pie', 6: 'columnStacked', 7: 'barStacked', 8: 'areaStacked', 9: 'scatter', 10: 'columnLine', 11: 'columnLineSecondary',
  12: 'column3D', 13: 'bar3D', 14: 'line3D', 15: 'area3D', 16: 'pie3D', 17: 'column3DStacked', 18: 'bar3DStacked', 19: 'area3DStacked', 20: 'column', 21: 'bar',
  22: 'bubble', 23: 'scatter', 24: 'bubble', 25: 'doughnut', 26: 'doughnut', 27: 'radar',
};
const ROUND: ReadonlySet<ChartKind> = new Set(['pie', 'pie3D', 'doughnut']);
// How a series is filled, for each kind of chart by itself, but nobody sets them apart.
const FILLS = [13, 12, 11, 15, 16, 17, 14, 10, 9, 8, 7, 6];
const MOST_SERIES = 1000;

// Where the values are from, as formulas: of each series, of its names, and of the names of what they are values of.
export interface ChartPlaces { readonly values: readonly (string | undefined)[]; readonly names: readonly (string | undefined)[]; readonly categories?: string; readonly allValues?: string; readonly allNames?: string }

export function chartOf(file: IwaPackage, drawn: Message, onSlide = false, places?: ChartPlaces, mediaOf?: MediaOf): Chart | undefined {
  const body = drawn.message(BODY), grid = body?.message(7);
  if (!body || !grid) return undefined;
  const kind = KINDS[body.number(1) ?? 1] ?? 'column', names = grid.texts(1), categories = grid.texts(2);
  const rows = grid.messages(3).slice(0, MOST_SERIES).map((row) => row.messages(1).map((value) => value.float(1) ?? value.float(2) ?? null)), isRound = ROUND.has(kind);
  if (!rows.length) return undefined;

  const looks = file.get(body.reference(10))?.message(BODY), title = looks?.flag(22) ? looks.text(23) ?? '' : undefined;
  const chart = createChart(kind, isRound ? slices(rows, names, places) : sourceOf(kind, rows, names, categories, places), { onSlide, ...(title !== undefined && { title }) });
  const fills = rows.map((_, i) => seriesFill(file, body, i, mediaOf)), shift = kind === 'scatter' ? 1 : 0;
  const { title: _, legend, noAutoTitle: _1, ...rest } = chart;
  return {
    ...rest, ...(title === undefined ? { noAutoTitle: true } : chart.title && { title: chart.title }), ...(looks?.flag(21) !== false && { legend: legend ?? { position: 'bottom' } }),
    series: chart.series.map((series, i): Series => (isRound ? { ...series, points: sliceLooks(fills) } : painted(series, fills[i + shift]))),
    ...(chart.axes && { axes: withTitles(chart.axes, file, body) }),
  };
}

const named = (values: readonly string[], formula?: string): ChartData => ({ values, ...(formula !== undefined && { formula }) });
const counted = (values: readonly (number | null)[], formula?: string): ChartData => ({ values, ...(formula !== undefined && { formula }) });

function sourceOf(kind: ChartKind, rows: readonly (readonly (number | null)[])[], names: readonly string[], categories: readonly string[], places?: ChartPlaces): ChartSource {
  const nameOf = (i: number): { readonly name?: ChartData } => (names[i] === undefined ? {} : { name: named([names[i]], places?.names[i]) }), data = (i: number): ChartData => counted(rows[i]!, places?.values[i]);
  // Of dots the first series is where they are from left to right. Bubbles have three series for each: across, up, and how large.
  if (kind === 'scatter' && rows.length > 1) return { categories: data(0), series: rows.slice(1).map((_, i) => ({ ...nameOf(i + 1), values: data(i + 1) })) };
  if (kind === 'bubble' && rows.length > 2) return { series: Array.from({ length: Math.floor(rows.length / 3) }, (_, i) => ({ ...nameOf(3 * i + 1), categories: data(3 * i), values: data(3 * i + 1), sizes: data(3 * i + 2) })) };
  return { categories: named(categories, places?.categories), series: rows.map((_, i) => ({ ...nameOf(i), values: data(i) })) };
}

// In a pie every series is a slice.
const slices = (rows: readonly (readonly (number | null)[])[], names: readonly string[], places?: ChartPlaces): ChartSource =>
  ({ categories: named(names, places?.allNames), series: [{ values: counted(rows.map(([value]) => (typeof value === 'number' ? Math.abs(value) : null)), places?.allValues) }] });
const sliceLooks = (fills: readonly (Fill | undefined)[]): Readonly<Record<number, DataPoint>> =>
  Object.fromEntries(fills.map((fill, i) => [i, { ...(fill && { fill }), line: { width: 1, fill: solid({ rgb: 'FFFFFF' }) } }]));

function painted(series: Series, fill: Fill | undefined): Series {
  if (!fill || fill.type === 'none') return series;
  const color = fill.type === 'solid' ? fill.color : fill.type === 'gradient' ? fill.stops[0]!.color : undefined;
  return {
    ...series, ...(series.fill && { fill }), ...(series.line?.width && series.line.fill?.type === 'solid' && color && { line: { ...series.line, fill: solid(color) } }),
    ...(series.marker?.fill && color && { marker: { ...series.marker, fill: solid(color), ...(series.marker.line && { line: { ...series.marker.line, fill: solid(color) } }) } }),
  };
}

// The theme has six styles, or how many there are, that series take in turn, and somebody may have changed those of the chart.
function seriesFill(file: IwaPackage, body: Message, index: number, mediaOf?: MediaOf): Fill | undefined {
  const own = body.message(18)?.messages(2).find((entry) => (entry.number(1) ?? 0) === index)?.reference(2), themed = body.references(17);
  for (const id of [own, themed[index % Math.max(1, themed.length)]]) {
    const look = file.get(id)?.message(BODY), field = FILLS.find((each) => [...(look?.message(each)?.fields ?? [])].length), fill = field === undefined ? undefined : fillOf(look!.message(field), mediaOf);
    if (fill && fill.type !== 'none') return fill;
  }
  return undefined;
}

function withTitles(axes: readonly Axis[], file: IwaPackage, body: Message): Axis[] {
  const [across, up] = [file.get(body.reference(16))?.message(BODY), ...body.references(14).map((id) => file.get(id)?.message(BODY))];
  const titles = { category: across?.flag(13) ? across.text(15) : undefined, value: up?.flag(14) ? up.text(16) : undefined };
  return axes.map((axis, i) => {
    const title = axis.type === 'value' && i > 0 ? titles.value : i === 0 ? titles.category : undefined;
    return title && i < 2 ? { ...axis, title: { text: richText(title) } } : axis;
  });
}
