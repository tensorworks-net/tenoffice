// Lines with their markers, areas, bubbles, and the lines and bars that join the series of a plot at each category.
import type { Point } from '../../drawing/geometry/path.ts';
import { rectPath, type Item, type PathCommand, type Rect } from '../../paint/scene.ts';
import type { ChartLook } from '../model.ts';
import type { Space } from './axes.ts';
import { slots } from './bars.ts';
import { curve, pieces, type Knot } from './curves.ts';
import { isStackedPlot, type PlotView, type PointView, type SeriesView } from './data.ts';
import type { ChartElement } from './elements.ts';
import { clipped, combine, draw, segment, tagged, together, type Kit } from './look.ts';
import { circle, drawMarker, fillLook, lineLook, markerOf } from './series-look.ts';

const NEAR = 0.5; // points: rounding does not put anything out of the plot

export const isIn = ({ x, y, width, height }: Rect, [px, py]: Point): boolean => px >= x - NEAR && px <= x + width + NEAR && py >= y - NEAR && py <= y + height + NEAR;

export const knotsOf = (view: SeriesView, { place }: Space): Knot[] => view.points.map(({ at, to, joined }) => ({ at: place(at, to), joined }));

export function drawLines(plot: PlotView, space: Space, kit: Kit): Item[] {
  const { type, scatterStyle, smooth: all } = plot.plot, lineless = type === 'scatter' && (scatterStyle === 'marker' || scatterStyle === 'none');
  return plot.series.flatMap((view) => {
    const smooth = view.series.smooth ?? all ?? false;
    return [...(lineless ? [] : seriesLine(view, knotsOf(view, space), smooth, space.box, kit)), ...seriesMarkers(view, space, kit)];
  });
}

export function seriesLine(view: SeriesView, knots: readonly Knot[], smooth: boolean, box: Rect, kit: Kit, closed = false): Item[] {
  const { series, points, index } = view, look = lineLook(view, undefined, kit), source: ChartElement = { element: 'series', series: index };
  const special = points.some((point) => series.points?.[point.index]?.line);
  let items: Item[];
  if (!special) {
    const path = curve(knots, smooth);
    items = draw(kit, closed && path.length ? [...path, ['Z']] : path, look, { fill: false, source });
  } else { // a point's line is the one that leads to it
    items = pieces(knots, smooth).flatMap((piece, i): Item[] => {
      const path: PathCommand[] = piece ? [['M', ...knots[i - 1]!.at], piece] : [];
      return draw(kit, path, lineLook(view, points[i]!.index, kit), { fill: false, source: { ...source, point: points[i]!.index } });
    });
  }
  return knots.every(({ at }) => isIn(box, at)) ? items : clipped(items, box);
}

export const seriesMarkers = (view: SeriesView, { box, place }: Pick<Space, 'box' | 'place'>, kit: Kit): Item[] => view.points.flatMap(({ at, to, index }) => {
  const middle = place(at, to), marker = isIn(box, middle) ? markerOf(view, index, kit) : undefined;
  return marker ? drawMarker(kit, marker, ...middle, { element: 'series', series: view.index, point: index }) : [];
});

// ---- areas ----

export function drawAreas(plot: PlotView, space: Space, kit: Kit): Item[] {
  const stacked = isStackedPlot(plot.plot), { place, ground, box } = space;
  return plot.series.flatMap((view) => {
    const { points } = view;
    if (!points.length) return [];
    const top = points.map(({ at, to }) => place(at, to)), bottom = points.map(({ at, from }) => place(at, stacked ? from : ground));
    const path = polygon([...top, ...bottom.toReversed()]);
    const items = draw(kit, path, fillLook(view, undefined, kit), { box: boundsOf([...top, ...bottom]), source: { element: 'series', series: view.index } });
    return [...top, ...bottom].every((point) => isIn(box, point)) ? items : clipped(items, box);
  });
}

export const polygon = (points: readonly Point[]): PathCommand[] => (points.length ? [...points.map((point, i): PathCommand => [i ? 'L' : 'M', ...point]), ['Z']] : []);

export function boundsOf(points: readonly Point[]): Rect {
  let [left, top] = points[0] ?? [0, 0], [right, bottom] = [left, top];
  for (const [x, y] of points) {
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

// ---- bubbles ----

const LARGEST = 0.25; // the diameter of the largest bubble, of the plot's shorter side

export function bubbleRadius(plot: PlotView, { box }: Pick<Space, 'box'>): (point: PointView) => number {
  const { bubbleScale = 100, negativeBubbles, sizeRepresents } = plot.plot;
  let largest = 0;
  for (const { points } of plot.series) for (const { size = 1 } of points) largest = Math.max(largest, Math.abs(size));
  const full = (Math.min(box.width, box.height) * LARGEST * Math.min(Math.max(bubbleScale, 0), 300)) / 200;
  return ({ size = 1 }) => {
    if (!largest || (size < 0 && !negativeBubbles)) return 0;
    const share = Math.abs(size) / largest;
    return full * (sizeRepresents === 'width' ? share : Math.sqrt(share));
  };
}

const GLOSS = { type: 'radial', stops: [{ at: 0, color: [255, 255, 255, 0.75] }, { at: 0.6, color: [255, 255, 255, 0] }, { at: 1, color: [0, 0, 0, 0.35] }] } as const;

export function drawBubbles(plot: PlotView, space: Space, kit: Kit): Item[] {
  const radius = bubbleRadius(plot, space);
  const items = plot.series.flatMap((view) => view.points.flatMap((point) => {
    const r = radius(point), [x, y] = space.place(point.at, point.to);
    if (!r) return [];
    const box = { x: x - r, y: y - r, width: 2 * r, height: 2 * r }, source = { element: 'series', series: view.index, point: point.index } as const;
    const round = view.series.points?.[point.index]?.bubble3D ?? view.series.bubble3D ?? plot.plot.bubble3D;
    const drawn = draw(kit, circle(x, y, r), fillLook(view, point.index, kit, (point.size ?? 0) < 0), { box, source });
    return round ? tagged([...drawn, { type: 'path', path: circle(x, y, r), fill: { ...GLOSS, center: [x - r * 0.3, y - r * 0.3], radius: r * 1.4 } }], source) : drawn;
  }));
  return clipped(items, space.box);
}

// ---- across the series ----

export function acrossSeries(plot: PlotView, space: Space, kit: Kit): Item[] {
  const { dropLines, highLowLines, upDownBars, id } = plot.plot, { place, ground, band, lying } = space;
  const ends = new Map<number, { low: number; high: number }>(); // by the place of the category
  for (const { points } of plot.series) for (const { at, to } of points) {
    const known = ends.get(at);
    if (known) { known.low = Math.min(known.low, to); known.high = Math.max(known.high, to); } else ends.set(at, { low: to, high: to });
  }
  const lines = (own: ChartLook | undefined, name: 'dropLines' | 'highLowLines', from: (end: { low: number; high: number }) => number): Item[] => {
    const look = own && combine(kit.auto.lines, own);
    const items = look ? [...ends].flatMap(([at, end]) => draw(kit, segment(...place(at, end.high), ...place(at, from(end))), look, { fill: false })) : [];
    return items.length ? [together(items, { element: name, plot: id })] : [];
  };
  const items = [...lines(dropLines, 'dropLines', () => ground), ...lines(highLowLines, 'highLowLines', ({ low }) => low)];
  const first = plot.series[0], last = plot.series.at(-1);
  if (upDownBars && first && last && first !== last) {
    const [slot] = slots(1, band, upDownBars), closing = new Map(last.points.map((point) => [point.at, point.to]));
    const looks = { upBars: combine(kit.auto.upBars, upDownBars.up), downBars: combine(kit.auto.downBars, upDownBars.down) };
    for (const { at, to: open } of first.points) {
      const close = closing.get(at);
      if (close === undefined || !slot) continue;
      const name = close >= open ? 'upBars' : 'downBars', [x1, y1] = place(at, open), [x2, y2] = place(at, close), half = slot.width / 2;
      const box = lying ? { x: Math.min(x1, x2), y: y1 - half, width: Math.abs(x2 - x1), height: 2 * half } : { x: x1 - half, y: Math.min(y1, y2), width: 2 * half, height: Math.abs(y2 - y1) };
      items.push(...draw(kit, rectPath(box), looks[name], { box, source: { element: name, plot: id } }));
    }
  }
  return items;
}
