// Plots between axes at right angles: bars, lines, areas, points, and any combination of them.
import type { Item } from '../../paint/scene.ts';
import type { PlotType } from '../model.ts';
import { axisLabels, axisLine, axisTitles, gridlines, plotBackground } from './axis-paint.ts';
import type { Arrangement } from './arrange.ts';
import { drawBoxes, drawWaterfall } from './newer-plots.ts';
import { groundOf, spaceOf, type AxisView, type Space } from './axes.ts';
import { BARS, barsOf, drawBars } from './bars.ts';
import { isStackedPlot, type PlotView, type SeriesView } from './data.ts';
import { drawErrorBars, drawTrendlines } from './extras.ts';
import { drawLabels, labelsOf, usualPosition, type Mark } from './labels.ts';
import { inOrder } from './legend.ts';
import { acrossSeries, bubbleRadius, drawAreas, drawBubbles, drawLines, isIn } from './lines.ts';
import type { Kit } from './look.ts';
import { markerSize } from './series-look.ts';

type Drawer = (plot: PlotView, space: Space, kit: Kit) => Item[];
const DRAWERS: Readonly<Partial<Record<PlotType, Drawer>>> = {
  bar: drawBars, area: drawAreas, line: drawLines, scatter: drawLines, stock: drawLines, bubble: drawBubbles,
  waterfall: drawWaterfall, histogram: drawBars, paretoLine: drawLines, funnel: drawBars, boxWhisker: drawBoxes,
};

export const isCartesian = ({ plot }: PlotView): boolean => DRAWERS[plot.type] !== undefined;

export function drawCartesian(plots: readonly PlotView[], arrangement: Arrangement, kit: Kit): Item[] {
  const usable = plots.filter(({ categoryAxis, valueAxis }) => categoryAxis && valueAxis), plotting = kit.rules.cartesianPlotArea(usable, arrangement, kit), { inner, axes, table } = plotting;
  const views = new Map<string, AxisView>(axes.map(({ view }) => [view.axis.id, view]));
  // Plots on second axes are drawn above the others.
  const [main] = usable, first = usable.filter((plot) => plot.valueAxis === main?.valueAxis), second = usable.filter((plot) => plot.valueAxis !== main?.valueAxis);
  const drawn = [...inOrder(first), ...inOrder(second)].map((plot) => {
    const category = views.get(plot.categoryAxis!.id)!.scale, value = views.get(plot.valueAxis!.id)!.scale;
    const space = spaceOf(inner, plot.plot.horizontal ?? false, category, value, groundOf(plot.categoryAxis, value));
    const offsets = offsetsOf(plot, space), onto = plot.series.flatMap((view) => {
      const offset = offsets.get(view) ?? 0;
      return [...drawTrendlines(view, space, offset, kit), ...drawErrorBars(view, space, offset, kit)];
    });
    return { items: [...DRAWERS[plot.plot.type]!(plot, space, kit), ...acrossSeries(plot, space, kit), ...onto], marks: marksOf(plot, space, kit) };
  });
  return [
    ...plotBackground(inner, kit),
    ...axes.flatMap(({ view }) => gridlines(view, inner, kit)),
    ...axes.flatMap(({ view }) => axisLine(view, inner, kit)),
    ...drawn.flatMap(({ items }) => items),
    ...axes.flatMap(({ view }) => axisLabels(view, inner, kit)),
    ...(table?.paint({ ...inner, height: inner.height + Math.max(0, ...axes.map(({ side, labels }) => (side === 'bottom' ? labels : 0))) }) ?? []),
    ...drawLabels(drawn.flatMap(({ marks }) => marks), kit),
    ...axes.flatMap((one) => axisTitles(one, plotting, kit)),
  ];
}

// Bars that stand side by side take what belongs to them along.
function offsetsOf(plot: PlotView, space: Space): Map<SeriesView, number> {
  const offsets = new Map<SeriesView, number>();
  if (!BARS.has(plot.plot.type) || !plot.series.some(({ series: { trendlines, errorBars } }) => trendlines ?? errorBars)) return offsets;
  for (const { view, point, box } of barsOf(plot, space)) {
    if (offsets.has(view)) continue;
    const [x, y] = space.place(point.at, point.to);
    offsets.set(view, space.lying ? y - (box.y + box.height / 2) : box.x + box.width / 2 - x);
  }
  return offsets;
}

function marksOf(plot: PlotView, space: Space, kit: Kit): Mark[] {
  if (!plot.series.some(labelsOf)) return [];
  const { type } = plot.plot, stacked = isStackedPlot(plot.plot);
  if (BARS.has(type)) {
    return barsOf(plot, space).map(({ view, point, box }): Mark => ({
      view, point, box, usual: usualPosition(view),
      grows: space.lying ? (point.value < 0 !== (space.value.at(1) < space.value.at(0)) ? 'left' : 'right') : point.value < 0 !== (space.value.at(1) < space.value.at(0)) ? 'down' : 'up',
    }));
  }
  const radius = type === 'bubble' ? bubbleRadius(plot, space) : undefined;
  return plot.series.flatMap((view) => view.points.flatMap((point): Mark[] => {
    const [x, y] = space.place(point.at, point.to), r = radius?.(point) ?? (type === 'area' ? 0 : markerSize(view, point, kit) / 2);
    if (!isIn(space.box, [x, y])) return [];
    const bottom = type === 'area' ? space.place(point.at, stacked ? point.from : space.ground)[1] : y;
    return [{ view, point, grows: 'up', usual: usualPosition(view), box: { x: x - r, y: Math.min(y, bottom) - r, width: 2 * r, height: Math.abs(bottom - y) + 2 * r } }];
  }));
}
