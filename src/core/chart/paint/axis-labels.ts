// The labels along an axis: which there are, whether they lie flat, break into lines or are turned, and how much room
// they take beside the axis.
import type { CharacterProps } from '../../text/properties.ts';
import type { Scene } from '../../paint/scene.ts';
import type { Axis, BuiltInUnit } from '../model.ts';
import type { Scale } from '../scale.ts';
import { categoryText, innerCategoryText, type Categories } from './data.ts';
import type { Kit } from './look.ts';
import { numberText } from './number.ts';
import { angleOf, layoutLabel, lineHeight, longestWord, paintTurned, stackingOf, textWidth, turnedSize, type Label } from './text.ts';

export interface AxisLabels {
  readonly room: number;                   // across the axis, without the gap to it
  readonly gap?: number;                   // that, if it does not go by the size of the letters
  readonly before: number;                 // how far they stick out at the axis' start and at its end
  readonly after: number;
  readonly every: number;                  // of the categories, one in so many has a label
  readonly angle: number;
  readonly placed: readonly PlacedLabel[]; // for those who put them elsewhere: the axes of 3-D charts
  // `edge` is where labels end that face the axis, `outwards` the direction from it: 1 is right or down. `start` and
  // `length` are the axis' own on the page.
  paint(edge: number, outwards: 1 | -1, start: number, length: number): Scene;
  readonly groups?: GroupedLabels;
}

// The outer levels of categories in groups, nearest to the axis first.
export interface GroupedLabels {
  readonly levels: readonly { readonly offset: number; readonly room: number; readonly spans: readonly { readonly from: number; readonly to: number; readonly label: Label }[] }[];
}

export const NO_LABELS: AxisLabels = { room: 0, before: 0, after: 0, every: 1, angle: 0, placed: [], paint: () => [] };

const FACTORS: Readonly<Record<BuiltInUnit, number>> = {
  hundreds: 1e2, thousands: 1e3, tenThousands: 1e4, hundredThousands: 1e5, millions: 1e6, tenMillions: 1e7, hundredMillions: 1e8, billions: 1e9, trillions: 1e12, percentage: 0.01,
};
export const unitFactor = ({ displayUnits }: Axis): number => (!displayUnits ? 1 : typeof displayUnits.unit === 'number' ? displayUnits.unit || 1 : FACTORS[displayUnits.unit]);

const ROUNDING = 0.01;
const LONGEST = 0.35;                      // of the chart, that turned labels or those beside a vertical axis take up
const MOST_LINES = 5;                      // or as many as leave the plot some room
const TURNED_PART = 0.3;
const LEFT = 3.07;                         // lines, that turned labels leave of the plot area at least, with what is around them
const DAYS_APART = 1.2;                    // lines, between dates that are turned

export interface PlacedLabel {
  readonly at: number;                     // 0–1 along the axis as it is drawn, from the left or the bottom
  readonly label: Label;
}

export interface Placement extends Spans {
  readonly vertical: boolean;
  readonly length: number;
  readonly font: CharacterProps;
}

// What labels below or above a plot are judged by, where that is not the axis' own length: Excel decides how they lie and
// how far they stick out before it knows that.
export interface Spans {
  readonly plain?: number;                 // the length with no labels sticking out, which says how many have room
  readonly reach?: number;                 // the length they are placed on to see how far they stick out
  readonly across?: number;                // the height of the plot area with all its labels
}

// ---- values ----

export function valueLabels(axis: Axis, { ticks, at }: Scale, format: string | undefined, placement: Placement, kit: Kit): AxisLabels {
  const { font, vertical } = placement, factor = unitFactor(axis), angle = angleOf(axis) ?? 0;
  const step = Math.max(1, Math.ceil(ticks.length / 200));
  const placed = ticks.filter((_, i) => i % step === 0).map((tick): PlacedLabel => ({
    at: at(tick), label: layoutLabel(numberText(tick / factor, format, kit.environment, kit.chart.date1904), font, kit.environment, { stacked: stackingOf(axis) }),
  }));
  return arranged(placed, angle, placement, 1);
}

export function valueTextWidth(axis: Axis, ticks: readonly number[], format: string | undefined, font: CharacterProps, kit: Kit): number {
  const factor = unitFactor(axis);
  let widest = 0;
  for (const tick of [ticks[0], ticks[1], ticks.at(-2), ticks.at(-1)]) {
    if (tick !== undefined) widest = Math.max(widest, textWidth(numberText(tick / factor, format, kit.environment, kit.chart.date1904), font, kit.environment));
  }
  return widest;
}

// ---- categories ----

export function categoryLabels(axis: Axis, scale: Scale, categories: Categories, placement: Placement, kit: Kit): AxisLabels {
  const { font, vertical, length, plain = length, across = Infinity } = placement, { environment } = kit;
  const inGroups = !axis.singleLevel && !scale.timeUnit;
  const text = (index: number): string => (inGroups ? innerCategoryText : categoryText)(categories, index, axis, environment, kit.chart.date1904);
  const texts = scale.timeUnit
    ? scale.ticks.map((tick) => numberText(tick, dateFormat(axis, categories), environment, kit.chart.date1904))
    : Array.from({ length: Math.max(categories.count, 1) }, (_, i) => (categories.count ? text(i) : '1'));
  const places = scale.timeUnit ? scale.ticks : texts.map((_, i) => i);
  const spacing = scale.timeUnit ? (texts.length > 1 ? Math.abs(scale.at(scale.ticks[1]!) - scale.at(scale.ticks[0]!)) * plain : plain) : scale.band * plain;
  const height = lineHeight(font, environment), high = across * TURNED_PART, longest = Math.max(Math.min(kit.height * LONGEST, across - LEFT * height), height / 2);
  const widest = Math.max(0, ...sampled(texts).map((line) => textWidth(line, font, environment)));
  const { angle, every, width } = vertical
    ? flatBeside(axis, spacing, height, Math.max(kit.width * LONGEST, 20))
    : along(axis, texts, { spacing, height, high, widest, longest, words: () => longestWord(sampled(texts), font, environment), slants: !(inGroups && categories.data?.levels?.length) }, scale.timeUnit !== undefined);

  const placed: PlacedLabel[] = [], lines = Math.max(1, Math.min(MOST_LINES, Math.floor((across - (LEFT - 1) * height) / height)));
  for (let i = 0; i < texts.length; i += every) {
    if (texts[i] === '') continue;
    const align = vertical ? 'right' : axis.labelAlign ?? 'center';
    const label = angle === 0 || vertical
      ? layoutLabel(texts[i]!, font, environment, { align, width, stacked: stackingOf(axis) })
      : layoutLabel(shortened(texts[i]!, width, font, kit), font, environment);
    const tooHigh = angle === 0 && !vertical && label.height > lines * height + ROUNDING;
    placed.push({ at: scale.at(places[i]!), label: !tooHigh ? label : lines === 1 ? layoutLabel(texts[i]!, font, environment) : layoutLabel(shortened(texts[i]!, width * lines * 0.8, font, kit), font, environment, { align, width }) });
  }
  const labels = arranged(placed, angle, placement, every);
  const groups = inGroups ? groupsOf(categories, scale, labels.room, placement, kit) : undefined;
  return groups ? { ...labels, groups, room: labels.room + groups.levels.reduce((sum, { room }) => sum + room, 0) } : labels;
}

export const dateFormat = (axis: Axis, { data }: Categories): string => (axis.formatLinked || !axis.format ? data?.format ?? axis.format ?? 'm/d/yyyy' : axis.format);

const sampled = (texts: readonly string[]): readonly string[] => {
  if (texts.length <= 300) return texts;
  return texts.toSorted((a, b) => b.length - a.length).slice(0, 50); // the widest is among the longest
};

// One in so many labels, if that is set.
const everyOf = ({ labelEvery }: Axis): number | undefined => (labelEvery === undefined ? undefined : Math.max(1, Math.round(labelEvery)));

const flatBeside = (axis: Axis, spacing: number, height: number, width: number): Way =>
  ({ angle: angleOf(axis) ?? 0, every: everyOf(axis) ?? skip(height, spacing), width });

interface Way {
  readonly angle: number;
  readonly every: number;
  readonly width: number;                  // that a label may take
}
const skip = (needed: number, spacing: number): number => (spacing > 0 ? Math.max(1, Math.ceil(needed / spacing - 0.02)) : 1);

interface Sizes {
  readonly spacing: number;
  readonly height: number;
  readonly high: number;                   // how long labels may be before they rather slant than stand
  readonly widest: number;
  readonly longest: number;
  readonly slants: boolean;                // names in groups do not: they stand
  words(): number;
}

// Flat if they fit, on several lines if that helps; then slanted, then upright, and only then some are left out.
function along(axis: Axis, texts: readonly string[], { spacing, height, high, widest, longest, slants, words }: Sizes, dates: boolean): Way {
  const given = angleOf(axis), set = everyOf(axis);
  const flat = (every: number): Way => ({ angle: 0, every, width: Math.max(spacing * every, 1) + ROUNDING });
  const slanted = (angle: number, every: number): Way => ({ angle, every, width: longest / Math.max(Math.abs(Math.sin((angle * Math.PI) / 180)), 0.2) });
  if (given !== undefined && given !== 0) return slanted(given, set ?? (dates ? 1 : skip(needs(given, height, widest), spacing)));
  if (stackingOf(axis)) return { angle: 0, every: set ?? skip(height, spacing), width: Infinity };
  if (set !== undefined && (given === 0 || words() <= spacing * set)) return flat(set);
  if (widest <= spacing || texts.length === 1) return flat(1);
  if (!dates && words() <= spacing) return flat(1);
  if (given === 0) return flat(skip(widest, spacing));
  const line = height * (dates ? DAYS_APART : 1), upright = skip(line, spacing), every = set ?? upright;
  if (every > 1 && set === undefined && skip(widest, spacing) <= upright * 1.5) return flat(skip(widest, spacing));
  return slanted(slants && needs(-45, widest > high ? height : line, widest) <= spacing * every ? -45 : -90, every);
}

// How far apart labels at an angle have to be for their lines not to touch.
const needs = (angle: number, height: number, widest: number): number => {
  const radians = (Math.abs(angle) * Math.PI) / 180;
  return Math.min(height / Math.max(Math.sin(radians), 0.01), widest * Math.cos(radians) + height * Math.sin(radians));
};

export function shortened(text: string, width: number, font: CharacterProps, { environment }: Kit): string {
  if (width === Infinity || textWidth(text, font, environment) <= width) return text;
  let low = 0, high = text.length;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (textWidth(`${text.slice(0, middle).trimEnd()}…`, font, environment) <= width) low = middle;
    else high = middle - 1;
  }
  return `${text.slice(0, low).trimEnd()}…`;
}

// ---- where they go ----

export function arranged(placed: readonly PlacedLabel[], angle: number, { vertical, length, reach = length }: Placement, every: number): AxisLabels {
  let room = 0, before = 0, after = 0;
  for (const { at, label } of placed) {
    const size = turnedSize(label, angle), slanted = !vertical && angle !== 0 && Math.abs(angle) < 89;
    const [across, along] = vertical ? [size.width, size.height] : [size.height, size.width];
    room = Math.max(room, across);
    // Slanted labels hang to one side of their place, and stick out a little on the other.
    const cos = Math.cos((angle * Math.PI) / 180), long = label.width * cos, high = label.height * cos;
    const back = slanted ? (angle < 0 ? long : high) : along / 2, forth = slanted ? (angle < 0 ? high : long) : along / 2;
    before = Math.max(before, back - at * reach);
    after = Math.max(after, forth - (1 - at) * reach);
  }
  return {
    room, before, after, every, angle, placed,
    paint: (edge, outwards, start, size) => placed.flatMap(({ at, label }) => {
      if (at < -0.001 || at > 1.001) return [];
      const place = vertical ? start + (1 - at) * size : start + at * size;
      if (vertical) {
        const { width } = turnedSize(label, angle);
        return angle ? paintTurned(label, angle, [0.5, 0.5], edge + (outwards * width) / 2, place) : label.paint(outwards < 0 ? edge - width : edge, place - label.height / 2);
      }
      if (!angle) return label.paint(place - label.width / 2, outwards > 0 ? edge : edge - label.height);
      const near = (label.height / 2) * Math.abs(Math.cos((angle * Math.PI) / 180));
      return paintTurned(label, angle, [(angle < 0) === (outwards > 0) ? 1 : 0, 0.5], place, edge + outwards * near);
    }),
  };
}

// ---- groups ----

export function groupsOf({ data, count }: Categories, scale: Scale, inner: number, { length, font }: Placement, kit: Kit): GroupedLabels | undefined {
  if (!data?.levels?.length) return undefined;
  const height = lineHeight(font, kit.environment), half = scale.band / 2;
  let offset = inner;
  const levels = data.levels.map((level) => {
    const starts = [...level.entries()].filter(([, value]) => value !== null && value !== undefined).map(([i]) => i);
    if (starts[0] !== 0) starts.unshift(0);
    const spans = starts.map((first, i) => {
      const last = (starts[i + 1] ?? count) - 1, a = scale.at(first), b = scale.at(last);
      const from = Math.min(a, b) - half, to = Math.max(a, b) + half, value = level[first];
      const label = layoutLabel(shortened(value === null || value === undefined ? '' : String(value), Math.max((to - from) * length - 2, 1), font, kit), font, kit.environment);
      return { from, to, label };
    });
    const room = height * 1.35, at = offset;
    offset += room;
    return { offset: at, room, spans };
  });
  return { levels };
}
