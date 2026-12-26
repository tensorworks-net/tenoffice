// Where the parts of a chart are in its model, by what hit testing calls them.
import { mapPath, type Op, type Path } from '../../document/op.ts';
import type { Chart } from '../model.ts';
import type { ChartElement } from '../paint/elements.ts';
import type { ChartPart, ChartSelection } from './context.ts';

export { entriesOf } from '../paint/elements.ts';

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

// The other way round, for parts that have a text: which one is at a path in the chart, ['axes', 1, 'title', 'text'].
export function partOfText(chart: Chart, path: Path): ChartElement | undefined {
  const [list, at, what, , point] = path, axis = list === 'axes' ? chart.axes[at as number]?.id : undefined, series = at as number;
  if (path.at(-1) !== 'text') return undefined;
  if (list === 'title') return { element: 'title' };
  if (axis !== undefined) return what === 'title' ? { element: 'axisTitle', axis } : what === 'displayUnits' ? { element: 'axisUnits', axis } : undefined;
  if (list !== 'series') return undefined;
  if (what === 'labels') return { element: 'label', series, point: Number(point) };
  return what === 'trendlines' ? { element: 'trendlineLabel', series, index: path[3] as number } : undefined;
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
