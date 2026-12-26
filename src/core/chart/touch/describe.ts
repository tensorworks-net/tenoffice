// What a part of a chart is called and what it says: for a small box beside the pointer, and the same for those who hear it when
// the arrow keys get there (`announceThing` of core/access).
import type { FormatNumber } from '../../access/describe.ts';
import type { AccessNode } from '../../access/tree.ts';
import type { AccessWords, ChartPartWords } from '../../access/words.ts';
import { plainText } from '../../text/text.ts';
import type { Axis, Chart, ChartTitle } from '../model.ts';
import { rangeOf } from '../scale.ts';
import { categoryText, isXY, nameOf, plotViews, valueText, type PlotView, type SeriesView } from '../paint/data.ts';
import { numberText } from '../paint/number.ts';
import { asNumber, numbersOf } from '../paint/statistics.ts';
import { trendlineName } from '../paint/trend.ts';
import { meantBy, type ChartPart } from './parts.ts';

export type DescribedPart = Pick<AccessNode, 'description'> & { readonly name: string };
interface Speech { readonly chart: Chart; readonly say: ChartPartWords; readonly environment: { readonly formatNumber?: FormatNumber } }

const known = new WeakMap<Chart, readonly PlotView[]>(); // the pointer asks again and again
function viewOf(chart: Chart, series: number): SeriesView | undefined {
  const views = known.get(chart) ?? plotViews(chart);
  known.set(chart, views);
  return views.flatMap((plot) => plot.series).find(({ index }) => index === series);
}

export function describePart(chart: Chart, part: ChartPart, { chart: { parts: say } }: AccessWords, format?: FormatNumber): DescribedPart {
  const speech: Speech = { chart, say, environment: format ? { formatNumber: format } : {} };
  switch (part.element) {
    case 'legendEntry': { const meant = meantBy(chart, part); return meant === part ? { name: say.legendEntry } : aboutSeries(meant, speech); }
    case 'axis': case 'axisTitle': case 'axisUnits': case 'majorGridlines': case 'minorGridlines': return aboutAxis(part, speech);
    case 'title': return told(say.title, titleText(chart.title));
    case 'shape': return told(say.shape, chart.shapes?.[part.shape]?.drawing.name);
    default: return 'series' in part ? aboutSeries(part, speech) : { name: say[part.element] };
  }
}

const told = (name: string, description: string | undefined): DescribedPart => (description ? { name, description } : { name });
const titleText = (title: ChartTitle | undefined): string => (title?.text ? plainText(title.text).replace(/\s+/g, ' ').trim() : '') || (title?.source?.values ?? []).filter((value) => value !== null).join(' ');

function aboutAxis({ element, axis: id }: Extract<ChartPart, { readonly axis: string }>, { chart: { axes, plots }, say }: Speech): DescribedPart {
  const axis = axes.find((one) => one.id === id), first = plots[0]?.axes ?? [], own = axis ? nameOfAxis(axis, !first.includes(id) && axis.type !== 'series', say) : say.axis;
  return told(element === 'axis' ? own : say.ofAxis[element](own), element === 'axis' || element === 'axisTitle' ? titleText(axis?.title) : undefined);
}
const nameOfAxis = ({ type, position }: Axis, isSecond: boolean, say: ChartPartWords): string =>
  say.axisOf(type === 'series' ? 'depth' : position === 'left' || position === 'right' ? 'vertical' : 'horizontal', type === 'date' ? 'category' : type, isSecond);

function aboutSeries(part: ChartPart, { chart, say, environment }: Speech): DescribedPart {
  if (!('series' in part)) return { name: say.legendEntry };
  const view = viewOf(chart, part.series), series = view?.series ?? chart.series[part.series], name = series ? nameOf(series) : '';
  switch (part.element) {
    case 'trendline': case 'trendlineLabel': { const line = series?.trendlines?.[part.index]; return { name: line ? trendlineName(line, name) : name }; }
    case 'errorBars': return { name: say.errorBars(name) };
    case 'labels': return { name: say.labels(name) };
  }
  if (!view) return { name };
  if (part.point !== undefined) return aboutPoint(view, part.point, name, { chart, say, environment });
  const range = rangeOf(numbersOf(view.series.values?.values)), text = (value: number): string => numberText(value, view.series.values?.format, environment, chart.date1904);
  return told(name, range && say.range(text(range.min), text(range.max)));
}

function aboutPoint({ series, plot: { plot, categories, categoryAxis }, points }: SeriesView, point: number, name: string, { chart: { date1904 }, say, environment }: Speech): DescribedPart {
  const value = valueText(series.values, point, undefined, environment, date1904);
  if (isXY(plot)) {
    const x = series.categories?.values.length ? valueText(series.categories, point, undefined, environment, date1904) : String(point + 1), size = valueText(series.sizes, point, undefined, environment, date1904);
    return { name, description: size ? say.sized(say.xy(x, value), size) : say.xy(x, value) };
  }
  const called = say.point(name, categoryText(categories, point, categoryAxis, environment, date1904)), all = SHARED.has(plot.type) ? points.reduce((sum, one) => sum + Math.abs(one.value), 0) : 0;
  return told(called, value && all ? say.share(value, numberText(Math.abs(asNumber(series.values?.values[point])) / all, '0%', environment)) : value);
}
const SHARED: ReadonlySet<string> = new Set(['pie', 'doughnut', 'ofPie']); // whose points are parts of a whole
