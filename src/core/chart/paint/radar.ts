// Radar charts: an axis for each category, all from one middle.
import type { Point } from '../../drawing/geometry/path.ts';
import type { Item, Rect } from '../../paint/scene.ts';
import { largest, type Scale } from '../scale.ts';
import type { Arrangement } from './arrange.ts';
import { axisFont, axisFormat, type AxisUse } from './axes.ts';
import { curve, type Knot } from './curves.ts';
import { categoryText, type PlotView, type SeriesView } from './data.ts';
import { drawLabels, usualPosition, type Mark } from './labels.ts';
import { boundsOf, polygon, seriesLine, seriesMarkers } from './lines.ts';
import { combine, draw, segment, together, type Kit } from './look.ts';
import { numberText } from './number.ts';
import { onCircle } from './round.ts';
import { fillLook, lineLook } from './series-look.ts';
import { layoutLabel, type Label } from './text.ts';
import { moved } from './titles.ts';

export interface Circle {
  readonly center: Point;
  readonly radius: number;
  amount(label: Label, at: Point): Point;  // where the label of a value goes that is there on the axis: its top left
  beyond(name: Label, degrees: number): Point; // where the name of a corner goes: its top left
}

const MARGIN = 6, FROM_AXIS = 9.6;

export function circleFor(names: readonly Label[], _angles: readonly number[], { free }: Arrangement, kit: Kit): Circle {
  const layout = kit.chart.plotArea?.layout, set = layout?.width !== undefined && layout.height !== undefined, area = set ? moved(free, layout, kit) : free;
  const tall = largest(names.map(({ height }) => height)) + 1, wide = largest(names.map(({ width }) => width)) + 2, margin = set ? 0 : MARGIN;
  const radius = Math.max(4, set && layout.inner ? Math.min(area.width, area.height) / 2 : Math.min(area.height / 2 - tall - margin, area.width / 2 - wide - margin));
  const center: Point = [area.x + area.width / 2, area.y + area.height / 2];
  return { center, radius, amount: ({ width, height }, [x, y]) => [x - FROM_AXIS - width, y - height / 2], beyond: (name, degrees) => atCorner(name, onCircle(center, radius, degrees), degrees) };
}

export function drawRadar(plots: readonly PlotView[], arrangement: Arrangement, kit: Kit): Item[] {
  const [first] = plots, count = Math.max(...plots.map(({ categories }) => categories.count));
  if (!first?.valueAxis || !count) return [];
  const { categoryAxis, valueAxis } = first, { environment, chart: { date1904 } } = kit;
  const font = categoryAxis ? axisFont(categoryAxis, kit) : kit.font, named = categoryAxis?.labels !== 'none' && !categoryAxis?.hidden;
  const names = Array.from({ length: named ? count : 0 }, (_, i) => layoutLabel(categoryText(first.categories, i, categoryAxis, environment, date1904), font, environment, { width: kit.width * kit.auto.measures.cornerWidth }));
  const turn = (first.plot.counterclockwise ? -360 : 360) / count, angles = Array.from({ length: count }, (_, i) => i * turn);

  const { center, radius, beyond, amount } = kit.rules.circleFor(names, angles, arrangement, kit);
  const use: AxisUse = { axis: valueAxis, vertical: true, x: false, plots }, valueFont = axisFont(valueAxis, kit);
  const scale: Scale = kit.rules.scaleOf(use, radius, valueFont, kit, 2 * radius); // by its two charts in python-pptx, PowerPoint goes by the diameter
  const place = (at: number, value: number): Point => onCircle(center, Math.max(0, scale.at(value)) * radius, at * turn);
  const items: Item[] = [], look = combine(kit.auto.axis, valueAxis), corners = Array.from({ length: count }, (_, i) => i);
  for (const [name, auto, ticks] of [['minorGridlines', kit.auto.minorGridlines, scale.minorTicks], ['majorGridlines', kit.auto.majorGridlines, scale.ticks]] as const) {
    const own = valueAxis[name];
    const lines = own ? ticks.flatMap((tick) => (tick > scale.min ? draw(kit, polygon(corners.map((i) => place(i, tick))), combine(auto, own), { fill: false }) : [])) : [];
    if (lines.length) items.push(together(lines, { element: name, axis: valueAxis.id }));
  }
  const spokes = valueAxis.hidden ? [] : [together(corners.flatMap((i) => draw(kit, segment(...center, ...place(i, scale.max)), look, { fill: false })), { element: 'axis', axis: valueAxis.id })];
  const covered = plots.some(({ plot }) => plot.radarStyle === 'filled'); // the axes would be hidden behind
  if (!covered) items.push(...spokes);

  const box: Rect = { x: center[0] - radius, y: center[1] - radius, width: 2 * radius, height: 2 * radius }, marks: Mark[] = [];
  for (const plot of plots) for (const view of plot.series) {
    const last = view.points.at(-1)?.index === count - 1, knots = view.points.map(({ at, to, joined }, i): Knot => ({ at: place(at, to), joined: joined || (i === 0 && last) }));
    if (plot.plot.radarStyle === 'filled') {
      const points = knots.map(({ at }) => at);
      items.push(...draw(kit, polygon(points), fillLook(view, undefined, kit), { box: boundsOf(points), source: { element: 'series', series: view.index } }));
    } else {
      const whole = view.points.length === count && knots.every(({ joined }) => joined), round = view.series.points && whole;
      items.push(...(round ? closing(view, knots, kit) : []), ...seriesLine(view, knots, false, box, kit, whole && !round));
      for (const marker of seriesMarkers(view, { box, place }, kit)) items.push(marker);
    }
    for (const point of view.points) {
      const [x, y] = place(point.at, point.to);
      marks.push({ view, point, box: { x, y, width: 0, height: 0 }, grows: 'up', usual: usualPosition(view) });
    }
  }

  if (covered) items.push(...spokes);

  const labels: Item[] = [];
  if (!valueAxis.hidden && valueAxis.labels !== 'none') {
    const format = axisFormat(use);
    for (const tick of scale.ticks) {
      const label = layoutLabel(numberText(tick, format, environment, date1904), valueFont, environment);
      labels.push(...label.paint(...amount(label, place(0, tick))));
    }
  }
  if (labels.length) items.push(together(labels, { element: 'axis', axis: valueAxis.id }));
  const around = names.flatMap((label, i) => label.paint(...beyond(label, angles[i]!)));
  if (around.length && categoryAxis) items.push(together(around, { element: 'axis', axis: categoryAxis.id }));
  return [...items, ...drawLabels(marks, kit)];
}

// Points with looks of their own are drawn piece by piece, the last leading back to the first as well.
function closing(view: SeriesView, knots: readonly Knot[], kit: Kit): Item[] {
  const first = knots[0], last = knots.at(-1);
  if (!first || !last) return [];
  return draw(kit, curve([{ ...last, joined: false }, { ...first, joined: true }], false), lineLook(view, undefined, kit), { fill: false, source: { element: 'series', series: view.index } });
}

// Just outside of a corner, on the side it points to.
function atCorner(label: Label, [x, y]: Point, degrees: number): Point {
  const angle = (degrees * Math.PI) / 180, across = Math.sin(angle), down = -Math.cos(angle);
  const dx = Math.abs(across) < 0.01 ? 0 : Math.sign(across), dy = Math.abs(down) > 0.95 ? Math.sign(down) : down * 0.5;
  return [x + dx * (label.width / 2 + 2) - label.width / 2, y + dy * (label.height / 2 + 1) - label.height / 2];
}
