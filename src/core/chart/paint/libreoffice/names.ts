// The labels along an axis as LibreOffice has them: flat if they do not touch each other, broken into lines or in two rows where the
// axis allows that, and else slanted. Only then some are left out.
import type { Axis } from '../../model.ts';
import type { Scale } from '../../scale.ts';
import { arranged, dateFormat, groupsOf, valueLabels, type AxisLabels, type PlacedLabel, type Placement } from '../axis-labels.ts';
import { axisFormat, type AxisUse } from '../axes.ts';
import { categoryText, innerCategoryText, type Categories } from '../data.ts';
import type { Kit } from '../look.ts';
import { numberText } from '../number.ts';
import { angleOf, layoutLabel, longestWord, type Label } from '../text.ts';
import { lineOf, mm } from './units.ts';

const BESIDE = mm(100), TICK = mm(150);    // from the axis to its labels, and what ticks add to that
const SLANT = -45;
const BREAKS_AT = 0.95;                    // of the room that a category has
const LONGEST = 0.6, TALLEST = 0.35;       // of the chart: a line beside an upright axis, and all the lines below one that lies
const EVER = 1e5;
const APART = 1.08;                        // of the height of a line, that they are from each other beside an upright axis

export function labelsOf(use: AxisUse, scale: Scale, placement: Placement, kit: Kit): AxisLabels {
  const { axis, plots } = use, outside = axis.majorTicks === 'outside' || axis.majorTicks === 'cross' || axis.majorTicks === undefined;
  const labels = scale.band === 0 ? valueLabels(axis, apart(scale, placement, kit), axisFormat(use), placement, kit) : namesOf(axis, scale, plots[0]!.categories, placement, kit);
  return { ...labels, gap: BESIDE + (outside ? TICK : 0) };
}

// Beside an upright axis not all amounts have room if the plot has become smaller since the steps were chosen.
function apart(scale: Scale, { vertical, length, font }: Placement, kit: Kit): Scale {
  const [first = 0, second = first] = scale.ticks, step = Math.abs(scale.at(second) - scale.at(first)) * length, every = Math.ceil(lineOf(font, kit) / Math.max(step, 0.01) - 0.01);
  return vertical && step > 0 && every > 1 ? { ...scale, ticks: scale.ticks.filter((_, i) => i % every === 0) } : scale;
}

function namesOf(axis: Axis, scale: Scale, categories: Categories, placement: Placement, kit: Kit): AxisLabels {
  const { font, vertical, length } = placement, { environment, chart: { date1904 } } = kit, { breaks = false, overlaps = false, staggered } = axis.labelFit ?? {};
  const inGroups = !axis.singleLevel && !scale.timeUnit, format = dateFormat(axis, categories);
  const texts = scale.timeUnit ? scale.ticks.map((tick) => numberText(tick, format, environment, date1904))
    : Array.from({ length: Math.max(categories.count, 1) }, (_, i) => (categories.count ? (inGroups ? innerCategoryText : categoryText)(categories, i, axis, environment, date1904) : '1'));
  const places = texts.map((_, i) => scale.at(scale.timeUnit ? scale.ticks[i]! : i)), spacing = places.length > 1 ? Math.abs(places[1]! - places[0]!) * length : length, line = lineOf(font, kit);
  const labels = (width: number): Label[] => texts.map((text) => layoutLabel(text, font, environment, { width, align: vertical ? 'right' : 'center' }));
  const every = (step: number): number => Math.max(1, Math.ceil(step / Math.max(spacing, 0.01)));
  const placed = (all: readonly Label[], angle: number, step = 1): AxisLabels =>
    slanting(arranged(all.flatMap((label, i): PlacedLabel[] => (i % step || !texts[i] ? [] : [{ at: places[i]!, label }])), angle, placement, step), placement);
  const withGroups = (own: AxisLabels): AxisLabels => {
    const groups = inGroups ? groupsOf(categories, scale, own.room, placement, kit) : undefined;
    return groups ? { ...own, groups, room: own.room + groups.levels.reduce((sum, { room }) => sum + room, 0) } : own;
  };

  const angle = angleOf(axis) ?? 0, upright = Math.abs(Math.sin((angle * Math.PI) / 180));
  if (vertical) return withGroups(placed(labels(breaks ? kit.width * LONGEST : EVER), angle, overlaps ? 1 : every(line * APART)));
  if (angle) return withGroups(placed(labels(breaks && upright > 0.99 ? kit.height * LONGEST : EVER), angle, overlaps ? 1 : every(line / upright)));

  const inLines = breaks && longestWord(texts, font, environment) <= spacing * BREAKS_AT, flat = labels(inLines ? spacing * BREAKS_AT : EVER);
  const apart = (step: number): boolean => flat.every(({ width }, i) => i < step || width + flat[i - step]!.width <= 2 * step * spacing), isLow = flat.every(({ height }) => height <= kit.height * TALLEST);
  if (staggered && (staggered !== 'auto' || !apart(1)) && apart(2)) return inTwoRows(flat, places, placement, staggered === 'odd' ? 0 : 1);
  if (overlaps || (isLow && apart(1))) return withGroups(placed(flat, 0));
  return withGroups(placed(labels(EVER), SLANT, every(line / Math.SQRT1_2)));
}

// Slanted ones hang from the middle of their shorter side, so half of that sticks out beyond their place, and beyond their other end.
function slanting(labels: AxisLabels, { vertical, length }: Placement): AxisLabels {
  const { angle, placed } = labels, turn = (angle * Math.PI) / 180, cos = Math.cos(turn);
  if (vertical || !angle || Math.abs(angle) > 89) return labels;
  let { before, after } = labels;
  for (const { at, label: { width, height } } of placed) {
    const corner = (height / 2) * Math.abs(Math.sin(turn)), [back, forth] = angle < 0 ? [width * cos + corner, corner] : [corner, width * cos + corner];
    before = Math.max(before, back - at * length);
    after = Math.max(after, forth - (1 - at) * length);
  }
  return { ...labels, before, after };
}

// `near` is the first of those that are nearer to the axis: every other one is.
function inTwoRows(labels: readonly Label[], places: readonly number[], placement: Placement, near: 0 | 1): AxisLabels {
  const [close, far] = [near, 1 - near].map((first) => arranged(labels.flatMap((label, i): PlacedLabel[] => (i % 2 === first ? [{ at: places[i]!, label }] : [])), 0, placement, 1)) as [AxisLabels, AxisLabels];
  return {
    ...close, room: close.room + far.room, before: Math.max(close.before, far.before), after: Math.max(close.after, far.after), placed: [...close.placed, ...far.placed],
    paint: (edge, outwards, start, length) => [...close.paint(edge, outwards, start, length), ...far.paint(edge + outwards * close.room, outwards, start, length)],
  };
}
