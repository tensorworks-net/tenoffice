// What is drawn onto the points of a series: error bars and trendlines.
import type { Item } from '../../paint/scene.ts';
import { paragraph, richText, run, type RichText } from '../../text/text.ts';
import type { ChartTitle } from '../model.ts';
import type { Space } from './axes.ts';
import { curve, type Knot } from './curves.ts';
import { isXY, type SeriesView } from './data.ts';
import { errorSpans, isAcross } from './errors.ts';
import { isIn } from './lines.ts';
import { clipped, combine, draw, segment, together, type Kit } from './look.ts';
import { fontOf } from './text.ts';
import { paintTitle, titleBox } from './titles.ts';
import { equationParts, rSquaredText, trendOf, type Trend } from './trend.ts';

const CAP = 3.5; // half the length of the stroke at the end of an error bar

// `offset` is how far a series is moved along the axis of categories, as bars are that stand side by side.
export function drawErrorBars(view: SeriesView, { place, lying, box }: Space, offset: number, kit: Kit): Item[] {
  return (view.series.errorBars ?? []).flatMap((bars, index) => {
    const look = combine(kit.auto.lines, bars), across = isAcross(bars, view), upright = across === lying;
    const items = errorSpans(bars, view).flatMap(({ point, from, to }) => {
      if (from === to) return [];
      const [[x1, y1], [x2, y2]] = across ? [place(from, point.to), place(to, point.to)] : [place(point.at, from), place(point.at, to)];
      const dx = lying ? 0 : offset, dy = lying ? -offset : 0;
      const cap = (x: number, y: number): Item[] => (bars.noEndCap ? [] : draw(kit, upright ? segment(x - CAP, y, x + CAP, y) : segment(x, y - CAP, x, y + CAP), look, { fill: false }));
      return [
        ...draw(kit, segment(x1 + dx, y1 + dy, x2 + dx, y2 + dy), look, { fill: false }),
        ...(bars.type === 'plus' ? [] : cap(x1 + dx, y1 + dy)), ...(bars.type === 'minus' ? [] : cap(x2 + dx, y2 + dy)),
      ];
    });
    return items.length ? clipped([together(items, { element: 'errorBars', series: view.index, index })], box) : [];
  });
}

export function drawTrendlines(view: SeriesView, space: Space, offset: number, kit: Kit): Item[] {
  // Categories count from 1, dates and x values are what they are.
  const { box, lying, category } = space, counted = !isXY(view.plot.plot) && !category.timeUnit ? 1 : 0;
  return (view.series.trendlines ?? []).flatMap((line, index) => {
    const trend = trendOf(line, view.points.map(({ at, to }) => [at + counted, to]));
    if (!trend?.points.length) return [];
    const knots = trend.points.map(([x, y], i): Knot => {
      const [px, py] = space.place(x - counted, y);
      return { at: lying ? [px, py - offset] : [px + offset, py], joined: i > 0 };
    });
    const source = { element: 'trendline', series: view.index, index } as const;
    const drawn = draw(kit, curve(knots, trend.curved), combine(kit.auto.lines, line), { fill: false, source });
    const inside = knots.filter(({ at }) => isIn(box, at)), end = inside.at(-1)?.at;
    const items = knots.length === inside.length ? drawn : clipped(drawn, box);
    if (!end || !(line.showEquation || line.showRSquared) || !trend.terms) return items;
    const label = titleBox(labelOf(line.label, trend, line.showEquation ?? false, line.showRSquared ?? false, kit), '', fontOf(kit.font), kit.width * 0.5, 0, kit);
    if (!label) return items;
    const x = Math.min(end[0], box.x + box.width) - label.label.width, y = Math.max(end[1] - label.label.height - 4, box.y);
    return [...items, ...paintTitle(label, x, y, { ...source, element: 'trendlineLabel' }, kit).scene];
  });
}

function labelOf(own: ChartTitle | undefined, trend: Trend, equation: boolean, rSquared: boolean, kit: Kit): ChartTitle {
  if (own?.text) return own;
  const format = own?.formatLinked ? undefined : own?.format;
  const text: RichText = richText([
    ...(equation ? [paragraph(equationParts(trend, format, kit.environment).map(({ text, raised }) => run(text, raised ? { baseline: 0.3 } : {})))] : []),
    ...(rSquared ? [paragraph(rSquaredText(trend, format, kit.environment))] : []),
  ]);
  return { ...own, text };
}
