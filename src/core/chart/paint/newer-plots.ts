// Draws waterfalls and box plots, whose numbers newer.ts has worked out.
import type { Color } from '../../color.ts';
import { rectPath, type Item, type PathData } from '../../paint/scene.ts';
import type { Space } from './axes.ts';
import { barBox, barsOf, drawBars, slots } from './bars.ts';
import type { PlotView } from './data.ts';
import type { ChartElement } from './elements.ts';
import { combine, draw, ofLook, segment, tagged, together, type Kit } from './look.ts';
import { circle, colorPlace, fillLook } from './series-look.ts';

// Its bars, and a line from the end of each to the next.
export function drawWaterfall(plot: PlotView, space: Space, kit: Kit): Item[] {
  const bars = barsOf(plot, space), joined = plot.series.flatMap((view) => {
    if (view.series.connectorLines === false) return [];
    const own = bars.filter((bar) => bar.view === view);
    return own.slice(1).flatMap((next, i) => {
      const { point, box } = own[i]!, [, y] = space.place(point.at, point.to);
      return draw(kit, segment(box.x + box.width, y, next.box.x, y), kit.auto.axis, { fill: false });
    });
  });
  return [...drawBars(plot, space, kit), ...(joined.length ? [together(joined, { element: 'seriesLines', plot: plot.plot.id })] : [])];
}

const cross = (x: number, y: number): PathData => [...segment(x - CROSS, y - CROSS, x + CROSS, y + CROSS), ...segment(x + CROSS, y - CROSS, x - CROSS, y + CROSS)];
const DOT = 2, CAP = 1 / 3, CROSS = 3;                  // an outlier's radius, how wide a whisker's end is, of the box, and how far the mark of the mean reaches

export function drawBoxes(plot: PlotView, space: Space, kit: Kit): Item[] {
  const all = slots(plot.series.length, space.band, plot.plot, plot.categoryAxis?.reversed);
  return plot.series.flatMap((view, i) => {
    const { offset, width } = all[i]!, { series, boxes = [] } = view, middles: (readonly [number, number])[] = [];
    const color = kit.auto.color(...colorPlace(view, undefined, kit)), outline: Color = { ...color, changes: [...(color.changes ?? []), ['shade', 0.5]] };
    const y = (value: number): number => space.place(0, value)[1];
    const line = combine({ line: { width: 0.75, fill: { type: 'solid', color: outline } } }, series.line && { line: series.line });
    const dotted = ofLook((look) => combine(look, { line: { fill: { type: 'none' } } })), outlined = ofLook((look) => combine(look, { line: line.line! }));
    const items = boxes.flatMap((box, index) => {
      if (!box) return [];
      const area = barBox(space, index, offset, width, box.first, box.third), x = area.x + area.width / 2, source: ChartElement = { element: 'series', series: view.index, point: index };
      const look = fillLook(view, index, kit), dot = dotted(look);
      const across = (value: number, wide: number): Item[] => draw(kit, segment(x - (width * wide) / 2, y(value), x + (width * wide) / 2, y(value)), line, { fill: false });
      middles.push([x, y(box.mean)]);
      const dots = [...(series.outliers === false ? [] : box.outliers), ...(series.innerPoints ? box.inner : [])];
      return tagged([
        ...draw(kit, segment(x, y(box.third), x, y(box.high)), line, { fill: false }), ...across(box.high, CAP),
        ...draw(kit, segment(x, y(box.first), x, y(box.low)), line, { fill: false }), ...across(box.low, CAP),
        ...draw(kit, rectPath(area), outlined(look), { box: area }), ...across(box.median, 1),
        ...dots.flatMap((value) => draw(kit, circle(x, y(value), DOT), dot)),
        ...(series.meanMarker === false ? [] : draw(kit, cross(x, y(box.mean)), line, { fill: false })),
      ], source);
    });
    const means = series.meanLine && middles.length > 1 ? draw(kit, middles.map(([mx, my], j) => [j ? 'L' : 'M', mx, my] as const), kit.auto.line(view.series.index, plot.series.length), { fill: false }) : [];
    return [...items, ...tagged(means, { element: 'series', series: view.index })];
  });
}
