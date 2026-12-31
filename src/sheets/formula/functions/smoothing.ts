// Forecasts by exponential smoothing: a level, a trend and seasons, each moved by a part of every error that is made on the
// way through the known values. And Fourier's transform.
//
// Nobody has written down what Excel does. From its results it is known, to the last digit, how the three are moved, how
// far off a forecast may be, what the statistics are of, and without seasons also where it starts from. The seasons that it
// starts with and its way to the weights are not, so that forecasts with seasons are near Excel's, not the same.
import { minOf } from '../../../core/lists.ts';
import type { CellError } from '../../model.ts';
import { fromSerial, daysInMonth } from '../dates.ts';
import { normalQuantile } from '../numeric/special.ts';
import { type Book, type Functions, fnAt, fn, logical, matrix, number, omittable, optional } from '../signature.ts';
import { DIV0, isError, Matrix, NUM, VALUE, type Value } from '../values.ts';
import { numbersOf } from './linear.ts';
import * as series from './series.ts';

interface Timeline {
  readonly values: readonly number[];
  readonly step: number;                   // the first one, as the timeline has it
  readonly year?: number;                  // the steps of a year, if they are months
  stepsTo(time: number): number;           // from the last value
}

const AGGREGATES: Readonly<Record<number, (list: readonly number[]) => number>> = {
  1: (list) => series.sum(list) / list.length, 2: (list) => list.length, 3: (list) => list.length, 4: series.largest, 5: (list) => series.median(list) as number, 6: series.smallest, 7: series.sum,
};

// Months, and years, are not all as long. If all days are the same one of their months, or all the last, they are counted.
function monthOf(times: readonly number[], date1904: boolean): ((time: number) => number) | undefined {
  const parts = times.map((time) => ({ ...fromSerial(time, date1904), time }));
  const isLast = parts.every(({ year, month, day }) => day === daysInMonth(year, month));
  if (times.some((time) => time < 0 || !Number.isInteger(time)) || !(isLast || parts.every(({ day }) => day === parts[0]!.day))) return undefined;
  const from = isLast ? 1 : 0;             // the end of a month is the beginning of the next
  return (time) => {
    const { year, month, day } = fromSerial(time + from, date1904);
    return year * 12 + month + (day - (isLast ? 1 : parts[0]!.day)) / daysInMonth(year, month);
  };
}

// Reuse the flat storage of long numeric columns without making a separate array for each row.
function samples(matrix: Matrix): readonly number[] | CellError {
  if (matrix.isFull && matrix.values.every((value) => typeof value === 'number')) return matrix.values;
  const grid = numbersOf(matrix);
  return isError(grid) ? grid : grid.flat();
}

// Evenly spaced values: several of one time become one, and gaps are filled with 0 or interpolated.
function timelineOf(values: Matrix, times: Matrix, book: Book, fill: number, aggregate: number): Timeline | CellError {
  const y = samples(values), x = samples(times);
  if (isError(y)) return y;
  if (isError(x)) return x;
  const calc = book.workbook.dialect === 'opendocument';
  const combine = AGGREGATES[calc ? Math.trunc(aggregate) : aggregate];
  if (calc) fill = Math.trunc(fill);
  if (y.length !== x.length) return { error: '#N/A' };
  if (!combine || (fill !== 0 && fill !== 1)) return calc ? VALUE : NUM;
  const byTime = new Map<number, number[]>();
  for (const [i, time] of x.entries()) {
    const group = byTime.get(time);
    if (group) group.push(y[i]!);
    else byTime.set(time, [y[i]!]);
  }
  const known = [...byTime].sort((a, b) => a[0] - b[0]).map(([time, list]) => [time, list.length > 1 ? combine(list) : list[0]!] as const);
  if (known.length < 2) return NUM;
  const first = known[1]![0] - known[0]![0], month = first >= 28 ? monthOf(known.map(([time]) => time), book.date1904) : undefined;
  const place = month ?? ((time: number) => time);
  const step = minOf(known.slice(1).map(([time], i) => place(time) - place(known[i]![0])));
  // Check before expanding a gap. The next step may be billions of periods away.
  // Excel counts missing samples against the full series, Calc against the supplied samples.
  const allowed = known.length < 4 ? 0 : Math.floor(3 * known.length / (calc ? 10 : 7));
  const result: number[] = [known[0]![1]];
  let missing = 0;
  for (let i = 1; i < known.length; i++) {
    const [before, from] = known[i - 1]!, [time, to] = known[i]!, steps = (place(time) - place(before)) / step, count = Math.round(steps);
    missing += count - 1;
    if (!Number.isFinite(count) || count < 1 || Math.abs(steps - count) > 1e-6 || missing > allowed) return calc ? VALUE : NUM;
    for (let k = 1; k < count; k++) result.push(fill ? from + (to - from) * (calc ? 0.5 : k / count) : 0);
    result.push(to);
  }
  const last = place(known.at(-1)![0]);
  return { values: result, step: first, ...(month && { year: Math.round(12 / step) }), stepsTo: (time) => (place(time) - last) / step };
}

// The length of a season: how many steps on the values, off their line, are most like themselves, compared with one step more
// or less. Where the timeline has months a year is preferred, as in Excel.
const MOST_COMPARED = 20_000;              // the last ones: it takes long, and more say nothing new
function seasonOf({ values, year }: Timeline): number {
  const { trend, level } = startOf(values, 1, false), rest = values.map((value, i) => value - level - trend * (i + 1)).slice(-MOST_COMPARED);
  const most = Math.min(Math.floor(rest.length / 2), 8760), alike: number[] = [];
  for (let by = 1; by <= most + 1; by++) {
    let total = 0;
    for (let i = by; i < rest.length; i++) total += rest[i]! * rest[i - by]!;
    alike.push(total);
  }
  const least = 1e-26 * series.sum(values.map((value) => value * value)), at = (by: number): number => alike[by - 1]!;
  let best = 1;
  for (let by = 2; by <= most; by++)
    if (at(by) > least && at(by) > at(by - 1) && at(by) >= at(by + 1) && (best === 1 || at(by) > at(best))) best = by;
  return best > 1 && year && year <= most && at(year) > at(best) / 2 ? year : best;
}

interface Start { readonly level: number; readonly trend: number; readonly seasons: readonly number[] }
interface Model extends Start { readonly alpha: number; readonly beta: number; readonly gamma: number; readonly errors: Float64Array }

// A line through the values, with a height of its own for each time of the season, that is moved to begin at the first value.
function startOf(values: readonly number[], length: number, multiply: boolean): Start {
  const count = Math.max(1, length), groups = Array.from({ length: count }, () => ({ time: 0, value: 0, count: 0 }));
  for (const [i, value] of values.entries()) {
    const group = groups[i % count]!;
    group.time += i;
    group.value += value;
    group.count++;
  }
  let up = 0, along = 0;
  for (const [i, value] of values.entries()) {
    const group = groups[i % count]!, time = i - group.time / group.count;
    up += time * (value - group.value / group.count);
    along += time * time;
  }
  const trend = up / along, heights = groups.map((group) => (group.value - trend * group.time) / group.count), middle = series.sum(heights) / count;
  const seasons = heights.map((height) => (multiply ? height / middle : height - middle));
  return { level: (multiply ? values[0]! / seasons[0]! : values[0]! - seasons[0]!) - trend, trend, seasons };
}

// Goes through the values, moving the level, the trend and the seasons by these parts of each error.
function smooth(values: readonly number[], start: Start, multiply: boolean, alpha: number, beta: number, gamma: number): Model {
  const seasons = [...start.seasons], isSeasonal = seasons.length > 1, errors = new Float64Array(values.length);
  let { level, trend } = start;
  for (let i = 0; i < values.length; i++) {
    const at = i % seasons.length, season = seasons[at]!, base = level + trend, error = values[i]! - (multiply ? base * season : base + season);
    errors[i] = error;
    level = base + (alpha * error) / (multiply ? season : 1);
    trend += (beta * error) / (multiply ? season : 1);
    if (isSeasonal) seasons[at] = season + (gamma * error) / (multiply ? base : 1);
  }
  return { alpha, beta, gamma, level, trend, seasons, errors };
}

const squares = ({ errors }: Model): number => errors.reduce((total, error) => total + error * error, 0);
const distance = ({ errors }: Model): number => errors.reduce((total, error) => total + Math.abs(error), 0);

// Of a few weights the ones that are off least, and then the one of their neighbors that is better in squares. Excel's
// weights look like that: 0.126, 0.501, 0.998.
const WEIGHTS = [0.001, 0.125, 0.25, 0.5, 0.75, 0.9, 0.999], NEAR = [0, -0.001, 0.001];
function bestModel(values: readonly number[], length: number, multiply: boolean): Model {
  const start = startOf(values, length, multiply);
  const best = (weights: readonly (readonly [number, number, number])[], measure: (model: Model) => number): Model => {
    let found: Model | undefined, least = Infinity;
    for (const [alpha, beta, gamma] of weights) {
      if (beta > alpha || gamma > 1.001 - alpha || Math.min(alpha, beta, gamma) < 0.001 || alpha > 0.999) continue;
      const model = smooth(values, start, multiply, alpha, beta, gamma), size = measure(model);
      if (found && !(size < least)) continue;
      [found, least] = [model, size];
    }
    return found!;
  };
  const all = (a: readonly number[], b: readonly number[], c: readonly number[]) => a.flatMap((x) => b.flatMap((y) => c.map((z) => [x, y, z] as const)));
  const { alpha, beta, gamma } = best(all(WEIGHTS, WEIGHTS, length > 1 ? WEIGHTS : [0.001]), distance);
  return best(all(NEAR.map((by) => alpha + by), NEAR.map((by) => beta + by), length > 1 ? NEAR.map((by) => gamma + by) : [0.001]), squares);
}

interface Forecast { readonly timeline: Timeline; readonly model: Model; readonly length: number; at(steps: number): number }
interface Wishes { readonly book: Book; readonly multiply: boolean; readonly season?: number | undefined; readonly fill?: number | undefined; readonly aggregate?: number | undefined }

function forecastOf(values: Matrix, times: Matrix, { book, multiply, season = 1, fill = 1, aggregate = 1 }: Wishes): Forecast | CellError {
  const timeline = timelineOf(values, times, book, fill, aggregate);
  if (isError(timeline)) return timeline;
  if (!Number.isInteger(season) || season < 0 || season > 8760) return NUM;
  const known = timeline.values, length = season === 1 ? seasonOf(timeline) : Math.max(1, season); // 1 means: find out. 0: there are none
  if (known.length < 2 * length && length > 1) return NUM;
  if (multiply && known.some((value) => value <= 0)) return NUM;
  const model = bestModel(known, length, multiply), last = known.length - 1;
  const at = (steps: number): number => {
    const whole = Math.floor(steps), part = steps - whole;
    const ahead = (k: number): number => {
      if (k <= 0) return known[last + k]!;
      const season = model.seasons[(last + k) % length]!, base = model.level + k * model.trend;
      return multiply ? base * season : base + season;
    };
    return part ? ahead(whole) * (1 - part) + ahead(whole + 1) * part : ahead(whole);
  };
  return { timeline, model, length, at };
}

const ets = (multiply: boolean) => fnAt([matrix, matrix, matrix, omittable(number), omittable(number), omittable(number)], ({ book }, targets, values, times, season, fill, aggregate) => {
  const forecast = forecastOf(values, times, { book, multiply, season, fill, aggregate });
  if (isError(forecast)) return forecast;
  return onlyValue(targets.map((target) => {
    if (typeof target !== 'number') return isError(target) ? target : VALUE;
    const steps = forecast.timeline.stepsTo(target);
    return steps < 1 - forecast.timeline.values.length ? NUM : forecast.at(steps);
  }));
});
// How far off a forecast may be with this confidence, growing with every step ahead.
const interval = (multiply: boolean) => fnAt([matrix, matrix, matrix, omittable(number), omittable(number), omittable(number), omittable(number)],
  ({ book }, targets, values, times, confidence = 0.95, season, fill, aggregate) => {
    if (confidence < 0 || confidence >= 1) return NUM;
    const forecast = forecastOf(values, times, { book, multiply, season, fill, aggregate });
    if (isError(forecast)) return forecast;
    const { model, length } = forecast, { alpha, beta, gamma } = model, usual = squares(model) / model.errors.length;
    return onlyValue(targets.map((target) => {
      if (typeof target !== 'number') return isError(target) ? target : VALUE;
      const steps = Math.ceil(forecast.timeline.stepsTo(target));
      if (steps < 1 || !Number.isFinite(steps)) return NUM;
      if (!confidence || !usual) return 0;
      // Sum (alpha + k*beta)^2 for k = 1 through steps - 1. At the end of
      // each complete season, add the cross terms for a further gamma.
      const n = steps - 1, seasons = length > 1 ? Math.floor(n / length) : 0;
      const variance = 1 + n * (alpha * alpha + steps * beta * (alpha + (2 * n + 1) * beta / 6))
        + seasons * gamma * (2 * alpha + gamma + (seasons + 1) * length * beta);
      return normalQuantile((1 + confidence) / 2) * Math.sqrt(usual * variance);
    }));
  });
// The weights, and how well the last season was forecast: its errors against the steps from value to value before it.
const statistic = (multiply: boolean) => fnAt([matrix, matrix, matrix, omittable(number), omittable(number), omittable(number)], ({ book }, values, times, kinds, season, fill, aggregate) => {
  const forecast = forecastOf(values, times, { book, multiply, season, fill, aggregate });
  if (isError(forecast)) return forecast;
  const { timeline: { values: known, step }, model: { alpha, beta, gamma, errors }, length } = forecast;
  const from = length > 1 ? known.length - length : 1, average = (list: readonly number[]): number => series.sum(list) / list.length;
  const before = length > 1 ? known.slice(0, from) : known, last = Array.from(errors.subarray(from)), sizes = last.map(Math.abs), absolute = average(sizes);
  const usual = average(before.slice(1).map((value, i) => Math.abs(value - before[i]!)));
  const relative = average(sizes.map((size, i) => size / ((Math.abs(known[from + i]!) + Math.abs(known[from + i]! - last[i]!)) / 2 || 1)));
  const statistics: readonly Value[] = [alpha, beta, gamma, usual ? absolute / usual : DIV0, relative, absolute, Math.sqrt(average(last.map((error) => error * error))), step, length];
  return onlyValue(kinds.map((kind) => statistics[Math.trunc(Number(kind)) - 1] ?? NUM));
});
const onlyValue = (values: Matrix): Matrix | Value => (values.size === 1 ? values.at(0, 0) : values);

// ---- Fourier ----

function transform(re: readonly number[], im: readonly number[], inverse: boolean): readonly [number, number][] {
  const count = re.length, sign = inverse ? 1 : -1;
  const angles = Array.from({ length: count }, (_, i) => (2 * Math.PI * i) / count);
  const cosines = angles.map(Math.cos), sines = angles.map(Math.sin);
  const step = (from: number, stride: number, size: number): [number, number][] => {
    if (size === 1) return [[re[from]!, im[from]!]];
    if (size % 2) {
      return Array.from({ length: size }, (_, k) => {
        let a = 0, b = 0;
        for (let i = 0; i < size; i++) {
          const place = ((i * k) % size) * stride, cos = cosines[place]!, sin = sign * sines[place]!;
          a += re[from + i * stride]! * cos - im[from + i * stride]! * sin;
          b += re[from + i * stride]! * sin + im[from + i * stride]! * cos;
        }
        return [a, b];
      });
    }
    const half = size / 2, even = step(from, stride * 2, half), odd = step(from + stride, stride * 2, half);
    const result = new Array<[number, number]>(size);
    for (let k = 0; k < half; k++) {
      const cos = cosines[k * stride]!, sin = sign * sines[k * stride]!, [a, b] = odd[k]!;
      const x = a * cos - b * sin, y = a * sin + b * cos;
      result[k] = [even[k]![0] + x, even[k]![1] + y];
      result[k + half] = [even[k]![0] - x, even[k]![1] - y];
    }
    return result;
  };
  return step(0, 1, count).map(([a, b]) => (inverse ? [a / count, b / count] : [a, b]));
}

export const functions: Functions = {
  'FORECAST.ETS': ets(false),
  'FORECAST.ETS.ADD': ets(false),
  'FORECAST.ETS.MULT': ets(true),
  'FORECAST.ETS.CONFINT': interval(false),
  'FORECAST.ETS.PI.ADD': interval(false),
  'FORECAST.ETS.PI.MULT': interval(true),
  'FORECAST.ETS.STAT': statistic(false),
  'FORECAST.ETS.STAT.ADD': statistic(false),
  'FORECAST.ETS.STAT.MULT': statistic(true),
  'FORECAST.ETS.SEASONALITY': fnAt([matrix, matrix, omittable(number), omittable(number)], ({ book }, values, times, fill = 1, aggregate = 1) => {
    const timeline = timelineOf(values, times, book, fill, aggregate);
    return isError(timeline) ? timeline : seasonOf(timeline);
  }),
  // LibreOffice's: one or two rows or columns (the second is imaginary), as parts or as size and angle.
  FOURIER: fn([matrix, logical, optional(logical), optional(logical), optional(number)], (values, byColumn, inverse = false, asPolar = false, least = 0) => {
    const grid = numbersOf(byColumn ? values : values.transposed());
    if (isError(grid)) return grid;
    if (grid[0]!.length > 2) return VALUE;
    const parts = transform(grid.map((row) => row[0]!), grid.map((row) => row[1] ?? 0), inverse);
    const result = Matrix.from(parts.map(([a, b]) => (!asPolar ? [a, b] : Math.hypot(a, b) < least ? [0, 0] : [Math.hypot(a, b), Math.atan2(b, a)])));
    return byColumn ? result : result.transposed();
  }),
};
