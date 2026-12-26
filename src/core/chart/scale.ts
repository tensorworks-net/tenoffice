// Where values go along an axis, and which of them get a tick. Excel's rules for limits it chooses itself are known
// (Microsoft's KB 101939 and 214075, corrected by Jon Peltier's measurements): room of a twentieth of the range beyond
// the data, zero unless all of the data is within a sixth of its largest value, and whole major units. The unit is the
// smallest of 1, 2, 5, 10… whose labels have room, which only the caller can tell.
import type { Axis, TimeUnit } from './model.ts';

export interface Range {
  readonly min: number;
  readonly max: number;
}

export interface Scale extends Range {
  readonly major: number;
  readonly minor: number;
  readonly band: number;                   // the part of the axis one category takes; 0 where there are none
  readonly ticks: readonly number[];
  readonly minorTicks: readonly number[];
  readonly logBase?: number;
  readonly timeUnit?: TimeUnit;
  at(value: number): number;               // 0 at the axis' left or bottom end, 1 at the other. Not limited to them
}

export type Fits = (ticks: readonly number[]) => boolean;

export interface ValueScaleOptions {
  readonly fits: Fits;                     // whether there is room for these ticks
  readonly overlap?: Fits;                 // whether their labels would lie on each other
  readonly tight?: boolean;                // no room beyond the data: 3-D charts, radars, surfaces
  readonly newer?: boolean;                // room by the data alone, however far they are from zero: the kinds since 2016
  readonly percent?: boolean;              // shares of a whole: to 100% and no further
}

const MOST_TICKS = 1000; // a unit someone set far too small must not hang the page
const FARTHEST = 1e150, NEAREST = 1e-300; // numbers beyond these have no squares, differences or logarithms
const LARGEST_BASE = 1000, LAST_DAY = 2_958_465; // Excel's own limits; the day is the last one of the year 9999

export const bounded = (value: number, most = FARTHEST, least = -most): number => Math.min(Math.max(value, least), most);
export const isDay = (value: number): boolean => value >= 0 && value <= LAST_DAY;

export function valueScale(axis: Axis, reached: Range | undefined, options: ValueScaleOptions): Scale {
  const data = reached && { min: bounded(reached.min), max: bounded(reached.max) };
  const { min, max, logBase = 0 } = axis;
  const given: Axis = { ...axis, ...(min !== undefined && { min: bounded(min) }), ...(max !== undefined && { max: bounded(max) }) };
  return logBase > 1 ? logScale(given, data, options, Math.min(logBase, LARGEST_BASE)) : linearScale(given, data, options);
}

function linearScale(given: Axis, data: Range | undefined, options: ValueScaleOptions): Scale {
  const crossed = given.min !== undefined && given.max !== undefined && given.min > given.max;
  const axis: Axis = crossed ? { ...given, min: given.max, max: given.min } : given;
  const limits = wanted(axis, data, options);
  let major = axis.majorUnit && axis.majorUnit > 0 ? axis.majorUnit : 0;
  let range = major ? rounded(axis, limits, major) : limits;
  if (!major) {
    for (const unit of units((limits.max - limits.min) / 100)) {
      major = unit;
      range = rounded(axis, limits, unit);
      if (unit >= limits.max - limits.min || options.fits(multiples(range, unit, axis.min))) break; // a larger one would only waste the space
    }
    // Excel leaves labels out rather than thinking again: the axis may end between two of them.
    while (major < range.max - range.min && options.overlap?.(multiples(range, major, axis.min))) major *= 2;
  } else if ((range.max - range.min) / major > MOST_TICKS) major = (range.max - range.min) / MOST_TICKS;
  const minor = axis.minorUnit && axis.minorUnit > 0 && (range.max - range.min) / axis.minorUnit <= MOST_TICKS ? axis.minorUnit : major / 5;
  const { min, max } = range;
  return {
    min, max, major, minor, band: 0,
    ticks: multiples(range, major, axis.min ?? (axis.max === undefined ? undefined : range.min)),
    minorTicks: multiples(range, minor, axis.min),
    at: placed(axis, (value) => (value - min) / (max - min)),
  };
}

// The limits before they are rounded to whole units: what is set, or the data and room around it.
function wanted(axis: Axis, data: Range | undefined, { tight, percent, newer }: ValueScaleOptions): Range {
  let low = axis.min ?? data?.min ?? 0, high = axis.max ?? data?.max ?? 1;
  if (axis.min === undefined && axis.max === undefined && low === high) { // one value: a bar from zero
    if (low > 0) low = 0;
    else if (high < 0) high = 0;
    else high = 1;
  }
  // Towards zero all the way, unless the data is within a sixth of its ends: then half the range. Away from it a twentieth
  // of all that is shown (Format-Axis/Data/Template.pptx: from 47.5 to 48.9 the axis goes on to 49.5), except above nothing but zeros.
  const span = high - low, isAll = span > Math.max(high, -low) / 6, empty = !data || (data.min === 0 && data.max === 0);
  const beyond = (end: number, set: number | undefined): number => (set !== undefined ? 0 : isAll ? Math.abs(end) : Math.min(span / 2, Math.abs(end)));
  const shown = newer && data ? data.max - data.min : low > 0 ? span + beyond(low, axis.min) : high < 0 ? span + beyond(high, axis.max) : span;
  const room = tight || percent || empty ? 0 : shown / 20;
  let min = low, max = high;
  if (axis.min === undefined) min = low < 0 ? low - room : isAll ? 0 : Math.max(low - span / 2, 0);
  if (axis.max === undefined) max = high > 0 ? high + room : isAll ? 0 : Math.min(high + span / 2, 0);
  if (max > min) return { min, max };
  // Limits that leave nothing: a set one wins, and the other makes room.
  return axis.min === undefined && axis.max !== undefined ? { min: max - (Math.abs(max) || 1), max } : { min, max: min + (Math.abs(min) || 1) };
}

// Automatic limits go out to whole units, set ones stay.
function rounded(axis: Axis, { min, max }: Range, unit: number): Range {
  const low = axis.min ?? clean(Math.floor(min / unit + 1e-9) * unit);
  if (axis.min === undefined && axis.max !== undefined) return { min: clean(axis.max - Math.max(Math.ceil((axis.max - min) / unit - 1e-9), 1) * unit), max: axis.max };
  const base = axis.min ?? 0; // units count from a limit that is set
  const high = axis.max ?? clean(base + Math.ceil((max - base) / unit - 1e-9) * unit);
  return { min: low, max: high > low ? high : low + unit };
}

export function* units(from: number): Generator<number> {
  let power = 10 ** Math.floor(Math.log10(from || 1));
  for (let i = 0; i < 40; i++, power *= 10) for (const step of [1, 2, 5]) if (step * power >= from) yield clean(step * power);
}

export function multiples({ min, max }: Range, unit: number, setMin: number | undefined): number[] {
  const start = setMin ?? clean(Math.ceil(min / unit - 1e-9) * unit);
  const count = Math.min(MOST_TICKS * 10, Math.floor((max - start) / unit + 1e-6));
  return Array.from({ length: count + 1 }, (_, i) => clean(start + i * unit));
}

export const clean = (value: number): number => (value === 0 ? 0 : Number(value.toPrecision(13)));

export const placed = (axis: Axis, part: (value: number) => number) => (axis.reversed ? (value: number) => 1 - part(value) : part);

function logScale(axis: Axis, data: Range | undefined, options: ValueScaleOptions, base: number): Scale {
  const log = (value: number): number => Math.log(value) / Math.log(base);
  const positive = (value: number | undefined): number | undefined => (value !== undefined && value > NEAREST ? value : undefined);
  const lowest = positive(data?.min) ?? 1, highest = Math.max(positive(data?.max) ?? base, lowest);
  const low = log(positive(axis.min) ?? base ** Math.floor(log(lowest) + 1e-9));
  let high = log(positive(axis.max) ?? base ** Math.ceil(log(highest) - 1e-9));
  if (high <= low) high = low + 1;
  const powers = (step: number): number[] =>
    Array.from({ length: Math.min(MOST_TICKS, Math.floor((high - low) / step + 1e-6) + 1) }, (_, i) => clean(base ** (low + i * step)));
  let step = Math.max(1, Math.round(positive(axis.majorUnit) === undefined ? 1 : log(axis.majorUnit!)));
  if (!axis.majorUnit) while (!options.fits(powers(step)) && step < high - low) step += Math.ceil(step / 10);
  const minorTicks: number[] = [];
  for (let power = Math.floor(low); power < high && minorTicks.length < MOST_TICKS; power++) {
    for (let i = 1; i < base; i++) {
      const value = i * base ** power;
      if (log(value) >= low - 1e-9 && log(value) <= high + 1e-9) minorTicks.push(clean(value));
    }
  }
  return {
    min: clean(base ** low), max: clean(base ** high), major: base ** step, minor: base, band: 0, logBase: base,
    ticks: powers(step), minorTicks,
    at: placed(axis, (value) => (value > 0 ? (log(value) - low) / (high - low) : -1e-3)), // what has no logarithm lies just below
  };
}

// ---- categories ----

export interface CategoryScaleOptions {
  readonly count: number;
  readonly between: boolean;               // values cross between categories, which then have a band each
  readonly every?: number;                 // a tick only every so many
}

// The value of a category is its place in the list, from 0.
export function categoryScale(axis: Axis, { count, between, every = 1 }: CategoryScaleOptions): Scale {
  const length = Math.max(count, 1), steps = between ? length : Math.max(length - 1, 1);
  const step = Math.max(1, Math.round(every));
  const ticks: number[] = [], minorTicks: number[] = []; // the latter halfway between the others, too
  for (let i = 0; i < length; i += step) {
    ticks.push(i);
    minorTicks.push(i);
    if (i + step / 2 < (between ? length : length - 1)) minorTicks.push(i + step / 2);
  }
  return {
    min: 0, max: length - 1, major: step, minor: step / 2, band: 1 / steps, ticks, minorTicks,
    at: placed(axis, (value) => (between ? value + 0.5 : length === 1 ? 0.5 : value) / steps),
  };
}

// ---- dates ----

// Days are Excel's: 1 is the first of January 1900, and 1900 had a 29th of February.
export interface CalendarDay {
  readonly year: number;
  readonly month: number;                  // 0–11
  readonly day: number;
}
const DAY = 86_400_000, EPOCH = Date.UTC(1899, 11, 30);

export function calendarDay(serial: number, date1904 = false): CalendarDay {
  const days = Math.floor(serial) + (date1904 ? 1462 : 0);
  const date = new Date(EPOCH + (days < 60 ? days + 1 : days) * DAY);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth(), day: date.getUTCDate() };
}

export function daySerial(year: number, month: number, day: number, date1904 = false): number {
  const days = Math.round((Date.UTC(year, month, day) - EPOCH) / DAY);
  return (days < 61 ? days - 1 : days) - (date1904 ? 1462 : 0);
}

export interface DateScaleOptions {
  readonly dates: readonly number[];
  readonly between: boolean;
  readonly date1904?: boolean;
  readonly fits: Fits;
}

const DAYS: Readonly<Record<TimeUnit, number>> = { days: 1, months: 30.4375, years: 365.25 };
const STEPS: Readonly<Record<TimeUnit, readonly number[]>> = {
  days: [1, 2, 7, 14], months: [1, 2, 3, 4, 6], years: [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000],
};
const UNITS: readonly TimeUnit[] = ['days', 'months', 'years'];

export function dateScale(axis: Axis, { dates, between, date1904 = false, fits }: DateScaleOptions): Scale {
  const known = dates.filter(Number.isFinite), range = rangeOf(known);
  const first = bounded(axis.min ?? range?.min ?? 1, LAST_DAY, 0), last = bounded(axis.max ?? range?.max ?? first, LAST_DAY, first);
  const base = axis.baseTimeUnit ?? smallestUnit(known, date1904);
  // A date's place, counted in base units from the axis' first.
  const count = (serial: number): number => {
    if (base === 'days') return serial;
    const { year, month } = calendarDay(serial, date1904);
    return base === 'years' ? year : year * 12 + month;
  };
  const start = count(first), units = Math.max(count(last) - start, 0);
  const steps = between ? units + 1 : Math.max(units, 1);

  const ticksOf = (every: number, unit: TimeUnit): number[] => {
    const ticks: number[] = [];
    const from = calendarDay(first, date1904);
    const step = Math.max(1, Math.round(every));
    for (let i = 0; i < MOST_TICKS; i++) {
      const at = unit === 'days' ? Math.floor(first) + i * step
        : unit === 'months' ? daySerial(from.year, from.month + i * step, Math.min(from.day, daysIn(from.year, from.month + i * step)), date1904)
          : daySerial(from.year + i * step, from.month, Math.min(from.day, daysIn(from.year + i * step, from.month)), date1904);
      if (at > last) break;
      ticks.push(at);
    }
    return ticks;
  };
  let unit = axis.majorTimeUnit ?? base, every = axis.majorUnit ?? 1;
  let ticks = ticksOf(every, unit);
  if (axis.majorUnit === undefined) {
    search: for (const candidate of UNITS.slice(UNITS.indexOf(unit), axis.majorTimeUnit ? UNITS.indexOf(unit) + 1 : undefined)) {
      for (const step of STEPS[candidate]) {
        [unit, every, ticks] = [candidate, step, ticksOf(step, candidate)];
        if (fits(ticks)) break search;
      }
    }
  }
  const minorTicks = axis.minorUnit || axis.minorTimeUnit ? ticksOf(axis.minorUnit ?? 1, axis.minorTimeUnit ?? base) : ticks;
  return {
    min: first, max: last, major: every * DAYS[unit], minor: DAYS[base], band: 1 / steps, ticks, minorTicks, timeUnit: base,
    at: placed(axis, (serial) => (count(serial) - start + (between ? 0.5 : units ? 0 : 0.5)) / steps),
  };
}

const daysIn = (year: number, month: number): number => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

// The largest unit in which no two dates are the same.
function smallestUnit(dates: readonly number[], date1904: boolean): TimeUnit {
  const days = [...new Set(dates.map(Math.floor))].sort((a, b) => a - b).map((date) => calendarDay(date, date1904));
  if (days.length < 2) return 'days';
  const months = days.map(({ year, month }) => year * 12 + month);
  const distinct = (values: readonly number[]): boolean => values.every((value, i) => i === 0 || value !== values[i - 1]);
  if (distinct(days.map(({ year }) => year))) return 'years';
  return distinct(months) ? 'months' : 'days';
}

export function rangeOf(values: Iterable<number>): Range | undefined {
  let min = Infinity, max = -Infinity;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return min <= max ? { min, max } : undefined;
}

// Math.max cannot take a hundred thousand arguments.
export const largest = (values: Iterable<number>): number => rangeOf(values)?.max ?? 0;
