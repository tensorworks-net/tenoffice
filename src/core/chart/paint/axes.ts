// Axes that lie along the sides of a plot area: which plots use them, how they are scaled, where they stand.
import type { Axis, PlotType, TickMark } from '../model.ts';
import type { Point } from '../../drawing/geometry/path.ts';
import type { Rect } from '../../paint/scene.ts';
import type { CharacterProps } from '../../text/properties.ts';
import { categoryScale, dateScale, rangeOf, valueScale, type Range, type Scale } from '../scale.ts';
import { categoryLabels, NO_LABELS, valueLabels, valueTextWidth, type AxisLabels } from './axis-labels.ts';
import { isFloating, isPercent, isXY, nameOf, type Categories, type PlotView } from './data.ts';
import { errorSpans, isAcross } from './errors.ts';
import type { Kit } from './look.ts';
import { GENERAL } from './number.ts';
import { angleOf, fontOf, lineHeight, turnedSize } from './text.ts';

export interface AxisUse {
  readonly axis: Axis;
  readonly vertical: boolean;              // it runs up the page
  readonly x: boolean;                     // the first of a plot's axes: categories, dates or x values
  readonly plots: readonly PlotView[];
}

export interface AxisView extends AxisUse {
  readonly font: CharacterProps;
  readonly scale: Scale;
  readonly labels: AxisLabels;
  readonly on?: AxisUse;                   // the axis it stands on
  readonly line: number;                   // where on that, 0–1 from the left or the bottom
  readonly labelsAt: number;               // where its labels start, on the same measure
  readonly outwards: 1 | -1;               // and in which direction they go: 1 is right or up
}

export function axisUses(plots: readonly PlotView[]): AxisUse[] {
  const uses = new Map<string, AxisUse>();
  const use = (axis: Axis | undefined, vertical: boolean, x: boolean, plot: PlotView): void => {
    if (!axis) return;
    const known = uses.get(axis.id);
    uses.set(axis.id, known ? { ...known, plots: [...known.plots, plot] } : { axis, vertical, x, plots: [plot] });
  };
  for (const plot of plots) {
    if (isContour(plot)) { // values are colors here, and the series go up the page
      use(plot.categoryAxis, false, true, plot);
      use(plot.depthAxis, true, true, { ...plot, categories: seriesNames(plot) });
      continue;
    }
    use(plot.categoryAxis, plot.plot.horizontal ?? false, true, plot);
    use(plot.valueAxis, !plot.plot.horizontal, false, plot);
  }
  return [...uses.values()];
}

export const isContour = ({ plot }: PlotView): boolean => plot.type === 'surface' && !plot.threeD;

// The series as the categories of an axis.
export const seriesNames = ({ series }: Pick<PlotView, 'series'>): Categories => ({ count: series.length, data: { values: series.map(({ series }) => nameOf(series)) } });

// ---- scales ----

const TIGHT: ReadonlySet<PlotType> = new Set<PlotType>(['radar', 'surface']);
const BANDS: ReadonlySet<PlotType> = new Set<PlotType>(['bar', 'stock', 'waterfall', 'histogram', 'boxWhisker', 'funnel']);
const MOST_UNITS = 10; // Excel would rather have few lines than all there is room for
const LEAST_SPACING = 1.02, LEAST_GAP = 0.5; // of the height of a line of text: up and down, and between labels side by side

export function valueRange({ plots, x }: AxisUse): Range | undefined {
  return rangeOf(function* values(): Generator<number> {
    for (const plot of plots) for (const view of plot.series) {
      const sizes = plot.plot.type === 'bubble' ? rangeOf(view.points.map((point) => (x ? point.at : point.to))) : undefined;
      const floating = !x && isFloating(plot.plot);
      for (const { at, from, to } of view.points) { yield x ? at : to; if (floating) yield from; }
      if (sizes) { // bubbles are larger than their middle
        const room = (sizes.max - sizes.min || Math.abs(sizes.max) || 1) / 10;
        yield sizes.max + room;
        if (sizes.min < 0) yield sizes.min - room;
      }
      for (const bars of view.series.errorBars ?? []) {
        if (isAcross(bars, view) !== x || (x && !isXY(plot.plot))) continue;
        for (const { from, to } of errorSpans(bars, view)) { yield from; yield to; }
      }
      if (x) for (const { forward = 0, backward = 0 } of view.series.trendlines ?? []) {
        const range = rangeOf(view.points.map(({ at }) => at));
        if (range) { yield range.max + forward; yield range.min - backward; }
      }
    }
  }());
}

// What values are shown as: the axis' own format, or that of the cells.
export function axisFormat({ axis, plots, x }: AxisUse): string | undefined {
  if (!axis.formatLinked && axis.format !== undefined) return axis.format;
  if (plots.some(({ plot }) => isPercent(plot))) return '0%';
  const [first] = plots.flatMap(({ series }) => series), format = (x ? first?.series.categories : first?.series.values)?.format;
  return format === undefined || format === GENERAL ? axis.format ?? format : format; // some files keep the cells' format only here
}

export function scaleOf(use: AxisUse, length: number, font: CharacterProps, kit: Kit): Scale {
  const { axis, plots, vertical, x } = use, height = lineHeight(font, kit.environment);
  if (!x || axis.type === 'value' || plots.some(({ plot }) => isXY(plot))) {
    const format = axisFormat(use), angle = angleOf(axis) ?? 0;
    return valueScale(axis, valueRange(use), {
      tight: plots.some(({ plot }) => plot.threeD || TIGHT.has(plot.type)),
      percent: !x && plots.length > 0 && plots.every(({ plot }) => isPercent(plot)),
      fits: (ticks) => {
        const spacing = length / Math.max(ticks.length - 1, 1);
        if (ticks.length - 1 > MOST_UNITS) return false;
        if (axis.labels === 'none' || axis.hidden) return spacing >= height * LEAST_SPACING;
        const size = turnedSize({ width: valueTextWidth(axis, ticks, format, font, kit), height }, angle);
        return vertical ? spacing >= size.height * LEAST_SPACING : spacing >= size.width + height * LEAST_GAP;
      },
    });
  }
  const [{ categories }] = plots as [PlotView], count = Math.max(...plots.map((plot) => plot.categories.count));
  const between = plots.some(({ plot }) => BANDS.has(plot.type)) || plots.some(({ plot, valueAxis }) => plot.type !== 'surface' && (valueAxis?.betweenCategories ?? plot.type !== 'area'));
  if (categories.dates) {
    return dateScale(axis, {
      dates: categories.dates, between, date1904: kit.chart.date1904 ?? false,
      fits: (ticks) => ticks.length < 2 || (length * (ticks[1]! - ticks[0]!)) / Math.max(ticks.at(-1)! - ticks[0]!, 1) >= height * 1.1,
    });
  }
  return categoryScale(axis, { count, between, ...(axis.tickEvery !== undefined && { every: axis.tickEvery }) });
}

// ---- where they stand ----

// The place on another axis where this one crosses it, 0–1 from the left or the bottom.
export function crossing({ crossesAt = 'auto' }: Axis, on: { readonly axis: Axis; readonly scale: Scale; readonly x: boolean } | undefined): number {
  if (!on) return 0;
  const { scale, axis } = on, low = axis.reversed ? 1 : 0;
  if (crossesAt === 'max') return 1 - low;
  if (crossesAt === 'min') return low;
  if (axis.type === 'category' || axis.type === 'series' || (axis.type === 'date' && !scale.timeUnit)) {
    if (crossesAt === 'auto') return low;
    const at = scale.at(crossesAt - 1), half = scale.at(0) === low ? 0 : scale.band / 2;
    return limited(axis.reversed ? at + half : at - half);
  }
  if (scale.timeUnit) return crossesAt === 'auto' ? low : limited(scale.at(crossesAt));
  return limited(scale.at(crossesAt === 'auto' ? Math.min(Math.max(scale.logBase ? scale.min : 0, scale.min), scale.max) : crossesAt));
}

const limited = (value: number): number => Math.min(1, Math.max(0, value));

export function axisView(use: AxisUse, uses: readonly AxisUse[], { width, height }: Pick<Rect, 'width' | 'height'>, scales: ReadonlyMap<string, Scale>, kit: Kit): AxisView {
  const { axis, vertical } = use, font = axisFont(axis, kit), scale = scales.get(axis.id)!;
  const on = uses.find((other) => other.axis.id === axis.crosses && other.vertical !== vertical)
    ?? uses.find((other) => other.vertical !== vertical && other.plots.some((plot) => use.plots.includes(plot)));
  const line = crossing(axis, on && { ...on, scale: scales.get(on.axis.id)! });
  const low = on?.axis.reversed ? 1 : 0, position = axis.labels ?? 'nextTo';
  // Labels are on the side of the low values, but outside where the axis stands at the other end.
  const outside = line === 1 - low && line !== low ? 1 - low : low;
  const side = position === 'low' ? low : position === 'high' ? 1 - low : outside;
  const labels = axis.hidden || position === 'none' ? NO_LABELS : labelsOf(use, scale, font, vertical ? height : width, kit);
  return { ...use, font, scale, labels, ...(on && { on }), line, labelsAt: position === 'nextTo' || position === 'none' ? line : side, outwards: side ? 1 : -1 };
}

export const axisFont = (axis: Axis, { font, auto }: Kit): CharacterProps => fontOf(font, auto.fonts.axis, axis.font);

function labelsOf(use: AxisUse, scale: Scale, font: CharacterProps, length: number, kit: Kit): AxisLabels {
  const placement = { vertical: use.vertical, length, font };
  return scale.band === 0 ? valueLabels(use.axis, scale, axisFormat(use), placement, kit) : categoryLabels(use.axis, scale, use.plots[0]!.categories, placement, kit);
}

// Where lines go: between categories where these have room of their own, and at the ticks elsewhere. 0–1.
export function places({ ticks, minorTicks, at, band, min }: Scale, { reversed }: Axis, minor: boolean): number[] {
  const found = (minor ? minorTicks : ticks).map(at), start = reversed ? 1 : 0;
  if (!band || at(min) === start) return found;
  return [...found.map((place) => place + (reversed ? 0.5 : -0.5) * band), 1 - start];
}

export const tickReach = (mark: TickMark, length: number): readonly [outside: number, inside: number] =>
  [mark === 'outside' || mark === 'cross' ? length : 0, mark === 'inside' || mark === 'cross' ? length : 0];

// ---- a plot between its axes ----

export interface Space {
  readonly box: Rect;
  readonly lying: boolean;                 // categories run up and values to the right: bars that lie
  readonly category: Scale;
  readonly value: Scale;
  readonly band: number;                   // points that a category takes
  readonly ground: number;                 // the value that bars and areas stand on: where the axis of categories is
  place(at: number, value: number): Point;
}

export function spaceOf(box: Rect, lying: boolean, category: Scale, value: Scale, ground: number): Space {
  const along = lying ? box.height : box.width;
  return {
    box, lying, category, value, ground, band: category.band * along,
    place: (at, amount) => {
      const a = category.at(at), b = value.at(amount);
      return lying ? [box.x + b * box.width, box.y + (1 - a) * box.height] : [box.x + a * box.width, box.y + (1 - b) * box.height];
    },
  };
}

// The value at which the axis of categories stands.
export function groundOf(category: Axis | undefined, value: Scale): number {
  const at = category?.crossesAt ?? 'auto';
  if (at === 'min') return value.min;
  if (at === 'max') return value.max;
  return Math.min(Math.max(at === 'auto' ? (value.logBase ? value.min : 0) : at, value.min), value.max);
}
