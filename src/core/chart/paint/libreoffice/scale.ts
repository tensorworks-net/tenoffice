// How LibreOffice chooses the limits and steps of an axis of values: at most ten steps of 1, 2 or 5, or as many as have room, from
// zero unless all values are far from it, and with another step where a value would nearly touch the end.
import type { CharacterProps } from '../../../text/properties.ts';
import type { Axis } from '../../model.ts';
import { clean, multiples, placed, rangeOf, units, type Range, type Scale } from '../../scale.ts';
import { valueTextWidth } from '../axis-labels.ts';
import { axisFormat, scaleOf as excelScale, type AxisUse } from '../axes.ts';
import { isFloating, isPercent, isXY } from '../data.ts';
import type { Kit } from '../look.ts';
import { angleOf, turnedSize } from '../text.ts';
import { lineOf } from './units.ts';

const MOST = 10, IN_RADARS = 2;            // steps
const FAR = 5 / 6;                         // from zero: the smallest value by the largest
const NEAR = 1 / 21;                       // the end of the axis: of its length
const ROUNDS = 5;

export function scaleOf(use: AxisUse, final: number, font: CharacterProps, kit: Kit, length = final): Scale {
  const { axis, plots, vertical, x } = use, isAmount = !x || axis.type === 'value' || plots.some(({ plot }) => isXY(plot));
  if (!isAmount) return excelScale(use, length, font, kit);
  if ((axis.logBase ?? 0) > 1) return excelScale({ ...use, axis: { ...axis, ...decades(axis, dataRange(use)) } }, length, font, kit);
  const percent = !x && plots.length > 0 && plots.every(({ plot }) => isPercent(plot)), isRadar = plots.some(({ plot }) => plot.type === 'radar'), isDeep = plots.some(({ plot }) => plot.threeD);
  const data = dataRange(use), scale = (most: number): Scale => linearScale(axis, data, { most, toZero: !x, loose: !percent && !isRadar && !isDeep });
  if (isRadar) return scale(IN_RADARS);
  const format = axisFormat(use), line = lineOf(font, kit), angle = angleOf(axis) ?? 0, across = (width: number) => turnedSize({ width, height: line }, angle);
  let most = MOST, widest = 0;
  for (let round = 0; round < ROUNDS; round++) {
    const found = scale(most), size = across(valueTextWidth(axis, found.ticks.slice(0, -1), format, font, kit));
    widest = Math.max(widest, vertical ? size.height : size.width);
    const fit = axis.hidden || axis.labels === 'none' ? MOST : Math.max(1, Math.min(MOST, Math.floor(length / widest + (vertical ? 0 : 0.2))));
    if (fit >= most) return found;
    most = fit;
  }
  return scale(most);
}

// Whole ones, and two at least, unless the first value is one.
function decades({ min, max, logBase = 10 }: Axis, data: Range | undefined): Pick<Axis, 'min' | 'max'> {
  const log = (value: number): number => Math.log(value) / Math.log(logBase);
  if (min !== undefined || !data || !(data.min > 0)) return {};
  const low = Math.floor(log(data.min) + 1e-9), high = Math.ceil(log(max ?? data.max) - 1e-9);
  return { min: logBase ** (high - low <= 1 && Math.abs(log(data.min)) > 1e-9 ? low - 1 : low) };
}

// Only of the points: error bars and trend lines may go on beyond the axis.
const dataRange = ({ plots, x }: AxisUse): Range | undefined => rangeOf(plots.flatMap(({ plot, series }) => series.flatMap(({ points }) => {
  const own = rangeOf(points.map((point) => (x ? point.at : point.to))), from = !x && isFloating(plot) ? rangeOf(points.map((point) => point.from)) : undefined;
  return [own, from].flatMap((one) => (one ? [one.min, one.max] : []));
})));

interface Wanted {
  readonly most: number;
  readonly toZero: boolean;                // it goes on as far as that, if that is not far
  readonly loose: boolean;                 // no value at its end
}

export function linearScale(axis: Axis, data: Range | undefined, { most, toZero, loose }: Wanted): Scale {
  const { min: from, max: to } = axis, free = { min: from === undefined, max: to === undefined }, given = { min: from ?? data?.min ?? 0, max: to ?? data?.max ?? 1 };
  let { min: low, max: high } = given;
  if (toZero && free.min && low > 0) low = low < high * FAR ? 0 : low - (high - low) / 2;
  if (toZero && free.max && high < 0) high = high > given.min * FAR ? 0 : high + (high - given.min) / 2;
  if (!(high > low)) [low, high] = from !== undefined ? [low, low + 1] : to !== undefined ? [high - 1, high] : low > 0 ? [0, high] : low < 0 ? [low, 0] : [0, 1];
  const ends = (unit: number): Range => {
    const up = (length: number): number => Math.ceil(length / unit - 1e-9) * unit, base = from ?? 0;
    let max = to ?? base + up(high - base), min = from ?? (to === undefined ? Math.floor(low / unit + 1e-9) * unit : to - up(to - low));
    const [last, first] = [max, min];
    if (loose && free.max && Math.abs(last) > unit * 1e-6 && last - given.max < (last - low) * NEAR) max += unit;
    if (loose && free.min && Math.abs(first) > unit * 1e-6 && given.min - first < (high - first) * NEAR) min -= unit;
    return { min: clean(min), max: clean(Math.max(max, min + unit * 1e-6)) };
  };
  const set = axis.majorUnit && axis.majorUnit > 0 && (high - low) / axis.majorUnit < 1000 ? axis.majorUnit : undefined;
  let major = set ?? 0;
  if (!set) for (const unit of units((high - low) / most / 2)) {
    const { min, max } = ends(major = unit);
    if ((max - min) / unit <= most + 1e-6) break;
  }
  const range = ends(major), { min, max } = range, minor = axis.minorUnit && axis.minorUnit > 0 && (max - min) / axis.minorUnit < 1000 ? axis.minorUnit : major / 5;
  const start = from ?? (to === undefined ? undefined : min);
  return { min, max, major, minor, band: 0, ticks: multiples(range, major, start), minorTicks: multiples(range, minor, start), at: placed(axis, (value) => (value - min) / (max - min)) };
}
