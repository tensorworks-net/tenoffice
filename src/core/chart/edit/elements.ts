// Where the parts of a chart are in its model, by what hit testing calls them.
import { mapPath, type Op, type Path } from '../../document/op.ts';
import type { Chart } from '../model.ts';
import { placeInOrder } from '../paint/elements.ts';
import type { ChartPart, ChartSelection } from './context.ts';

const BACKGROUNDS: Readonly<Partial<Record<ChartPart['element'], Path>>> = {
  chart: ['area'], plotArea: ['plotArea'], title: ['title'], legend: ['legend'], dataTable: ['dataTable'], floor: ['floor'], sideWall: ['sideWall'], backWall: ['backWall'],
};
const ON_AXES = { axis: [], axisTitle: ['title'], axisUnits: ['displayUnits', 'label'], majorGridlines: ['majorGridlines'], minorGridlines: ['minorGridlines'] } as const;
const ON_PLOTS = { dropLines: ['dropLines'], highLowLines: ['highLowLines'], upBars: ['upDownBars', 'up'], downBars: ['upDownBars', 'down'], seriesLines: ['seriesLines'] } as const;

// The path, inside the chart, of what says how a part looks. There may be nothing there yet; undefined if the part cannot be.
export function pathOf(chart: Chart, part: ChartPart): Path | undefined {
  switch (part.element) {
    case 'axis': case 'axisTitle': case 'axisUnits': case 'majorGridlines': case 'minorGridlines': {
      const at = chart.axes.findIndex(({ id }) => id === part.axis);
      return at < 0 || (part.element === 'axisUnits' && !chart.axes[at]!.displayUnits) ? undefined : ['axes', at, ...ON_AXES[part.element]];
    }
    case 'dropLines': case 'highLowLines': case 'upBars': case 'downBars': case 'seriesLines': {
      const at = chart.plots.findIndex(({ id }) => id === part.plot);
      return at < 0 ? undefined : ['plots', at, ...ON_PLOTS[part.element]];
    }
    case 'legendEntry': return chart.legend && ['legend', 'entries', part.entry];
    case 'shape': return chart.shapes?.[part.shape] && ['shapes', part.shape, 'drawing'];
    case 'series': case 'labels': case 'label': case 'trendline': case 'trendlineLabel': case 'errorBars': break;
    default: return BACKGROUNDS[part.element];
  }
  const series = chart.series[part.series], own = ['series', part.series];
  if (!series) return undefined;
  switch (part.element) {
    case 'series': return part.point === undefined ? own : [...own, 'points', part.point];
    case 'labels': return [...own, 'labels'];
    case 'label': return [...own, 'labels', 'points', part.point];
    case 'errorBars': return series.errorBars?.[part.index] && [...own, 'errorBars', part.index];
    default: return series.trendlines?.[part.index] && [...own, 'trendlines', part.index, ...(part.element === 'trendlineLabel' ? ['label'] : [])];
  }
}

// What is selected after an operation by somebody else: series are named by their place, which may be another one then.
// Undefined if the chart is gone; without its part if only that is.
export function mapChartSelection(selection: ChartSelection, op: Op): ChartSelection | undefined {
  const path = mapPath(selection.path, op), { element } = selection;
  if (!path) return undefined;
  const list = element && 'series' in element ? ['series', element.series] : element?.element === 'shape' ? ['shapes', element.shape] : undefined;
  if (!list || !element) return { ...selection, path };
  const own = mapPath([...selection.path, 'chart', ...list], op), part = own && 'index' in element ? mapPath([...selection.path, 'chart', ...list, element.element === 'errorBars' ? 'errorBars' : 'trendlines', element.index], op) : own;
  if (!own || !part) return { path };
  const place = own.at(-1) as number;
  return { path, element: { ...element, ...(element.element === 'shape' ? { shape: place } : { series: place }), ...('index' in element && { index: part.at(-1) as number }) } as ChartPart };
}

const ROUND: ReadonlySet<string> = new Set(['pie', 'doughnut', 'ofPie']), OWN_ENTRIES: ReadonlySet<string> = new Set(['surface', 'waterfall', 'treemap', 'sunburst', 'map', 'paretoLine']);

// What the legend lists, in the order in which its entries are counted: names that stay the same when things move.
export function entriesOf({ plots, series }: Chart): readonly string[] {
  const entries: string[] = [], lines: string[] = [];
  for (const { id, type, varyColors } of plots.toSorted((a, b) => placeInOrder(a.type) - placeInOrder(b.type))) {
    const own = series.filter(({ plot, hidden }) => plot === id && !hidden);
    if (OWN_ENTRIES.has(type)) return [];
    if (varyColors && own[0] && (ROUND.has(type) || own.length === 1)) entries.push(...Array.from({ length: Math.max(own[0].values?.values.length ?? 0, own[0].categories?.values.length ?? 0) }, (_, i) => `${id}:${i}`));
    else for (const { index, trendlines = [] } of own) { entries.push(`${index}`); lines.push(...trendlines.map((_, i) => `${index}/${i}`)); }
  }
  return [...entries, ...lines];
}
