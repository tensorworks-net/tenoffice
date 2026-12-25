// Bars and columns, and what goes with them. Waterfalls, histograms and funnels are drawn by the same functions.
import type { Item, Rect } from '../../paint/scene.ts';
import { rectPath } from '../../paint/scene.ts';
import type { Plot, PlotType } from '../model.ts';
import type { PointView, SeriesView, PlotView } from './data.ts';
import { isFloating, isStackedPlot } from './data.ts';
import type { Space } from './axes.ts';
import { combine, draw, segment, together, type Kit } from './look.ts';
import { fillLook } from './series-look.ts';
import { pictureBar } from './pictures.ts';

export const BARS: ReadonlySet<PlotType> = new Set<PlotType>(['bar', 'waterfall', 'histogram', 'funnel']);

export interface BarSlot {
  readonly offset: number;                 // from the middle of the category to that of the bar, and its width: points along the axis
  readonly width: number;
}

// How wide bars are. Bars of a group overlap by a part of their width, and the gap between groups is given in widths too.
// Where categories go the other way, so do the bars in them.
export function slots(count: number, band: number, { gapWidth = 150, overlap = 0 }: Pick<Plot, 'gapWidth' | 'overlap'>, reversed = false): BarSlot[] {
  const step = 1 - Math.min(Math.max(overlap, -100), 100) / 100, group = 1 + (count - 1) * step;
  const width = band / (group + Math.max(gapWidth, 0) / 100);
  return Array.from({ length: count }, (_, i) => ({ width, offset: (i * step + 0.5 - group / 2) * (reversed ? -width : width) }));
}

export interface Bar {
  readonly view: SeriesView;
  readonly point: PointView;
  readonly box: Rect;
}

// All bars of a plot, in the order they are drawn in.
export function barsOf(plot: PlotView, space: Space): Bar[] {
  const { plot: { gapWidth, overlap, threeD }, series, categoryAxis } = plot, floating = isFloating(plot.plot);
  const all = slots(series.length, space.band, { gapWidth: gapWidth ?? 150, overlap: threeD && floating ? 100 : overlap ?? 0 }, categoryAxis?.reversed); // in three dimensions stacks need not say so
  return series.flatMap((view, i) => view.points.map((point): Bar => {
    const { offset, width } = all[i]!;
    return { view, point, box: barBox(space, point.at, offset, width, floating ? point.from : space.ground, point.to) };
  }));
}

// Bars end where the plot does.
export function barBox({ place, lying, box }: Space, at: number, offset: number, width: number, from: number, to: number): Rect {
  const inX = (x: number): number => Math.min(Math.max(x, box.x), box.x + box.width), inY = (y: number): number => Math.min(Math.max(y, box.y), box.y + box.height);
  let [x1, y1] = place(at, from), [x2, y2] = place(at, to);
  if (lying) [x1, x2] = [inX(x1), inX(x2)];
  else [y1, y2] = [inY(y1), inY(y2)];
  return lying
    ? { x: Math.min(x1, x2), y: y1 - offset - width / 2, width: Math.abs(x2 - x1), height: width }
    : { x: x1 + offset - width / 2, y: Math.min(y1, y2), width, height: Math.abs(y2 - y1) };
}

export function drawBars(plot: PlotView, space: Space, kit: Kit): Item[] {
  const bars = barsOf(plot, space), items: Item[] = [];
  for (const { view, point, box } of bars) {
    const source = { element: 'series', series: view.index, point: point.index } as const, look = fillLook(view, point.index, kit, point.value < 0);
    items.push(...(pictureBar(view, point, box, look, space, kit, source) ?? draw(kit, rectPath(box), look, { box, source })));
  }
  const lines = plot.plot.seriesLines;
  if (lines && isStackedPlot(plot.plot)) {
    const look = combine(kit.auto.lines, lines), joined: Item[] = [];
    for (const view of plot.series) {
      const own = bars.filter((bar) => bar.view === view);
      for (let i = 1; i < own.length; i++) {
        const a = own[i - 1]!, b = own[i]!, [x1, y1] = space.place(a.point.at, a.point.to), [x2, y2] = space.place(b.point.at, b.point.to);
        joined.push(...draw(kit, space.lying ? segment(x1, a.box.y, x2, b.box.y + b.box.height) : segment(a.box.x + a.box.width, y1, b.box.x, y2), look, { fill: false }));
      }
    }
    if (joined.length) items.push(together(joined, { element: 'seriesLines', plot: plot.plot.id }));
  }
  return items;
}
