// Forecasts by exponential smoothing (Holt and Winters): a level, a trend and seasons, each updated a little by every new
// value. How much, is found by trying what would have forecast the known values best. And Fourier's transform.
import type { CellError } from '../../model.ts';
import { normalQuantile } from '../numeric/special.ts';
import { type Functions, fn, integer, logical, matrix, number, omittable, optional } from '../signature.ts';
import { DIV0, isError, Matrix, NUM, VALUE, type Value } from '../values.ts';
import { numbersOf } from './linear.ts';
import * as series from './series.ts';

interface Timeline { readonly values: readonly number[]; readonly start: number; readonly step: number }

const AGGREGATES: Readonly<Record<number, (list: readonly number[]) => number>> = {
  1: (list) => series.sum(list) / list.length, 2: (list) => list.length, 3: (list) => list.length, 4: series.largest, 5: (list) => series.median(list) as number, 6: series.smallest, 7: series.sum,
};

// Evenly spaced values: several of one time become one, and gaps are filled with 0 or what is halfway.
function timelineOf(values: Matrix, times: Matrix, fill: number, aggregate: number): Timeline | CellError {
  const ys = numbersOf(values), xs = numbersOf(times);
  if (isError(ys)) return ys;
  if (isError(xs)) return xs;
  const y = ys.flat(), x = xs.flat(), combine = AGGREGATES[aggregate];
  if (y.length !== x.length) return { error: '#N/A' };
  if (!combine || (fill !== 0 && fill !== 1)) return NUM;
  const byTime = new Map<number, number[]>();
  for (const [i, time] of x.entries()) byTime.set(time, [...byTime.get(time) ?? [], y[i]!]);
  const known = [...byTime].sort((a, b) => a[0] - b[0]).map(([time, list]) => [time, list.length > 1 ? combine(list) : list[0]!] as const);
  if (known.length < 2) return NUM;
  const step = Math.min(...known.slice(1).map(([time], i) => time - known[i]![0]));
  const result: number[] = [known[0]![1]];
  for (let i = 1; i < known.length; i++) {
    const [before, from] = known[i - 1]!, [time, to] = known[i]!, steps = (time - before) / step;
    // Months are not all as long, but they are one step each.
    const count = Math.abs(steps - Math.round(steps)) < 1e-6 || step >= 28 ? Math.round(steps) : NaN;
    if (Number.isNaN(count)) return NUM;
    for (let k = 1; k < count; k++) result.push(fill ? from + ((to - from) * k) / count : 0);
    result.push(to);
  }
  if (result.length - known.length > 0.3 * result.length + 1) return NUM;
  return { values: result, start: known[0]![0], step };
}

// The length of a season: where the values, without their trend, look most like themselves some steps later.
function seasonOf(values: readonly number[]): number {
  let best = 1, least = Infinity;
  for (let length = Math.floor(values.length / 2); length >= 1; length--) {
    let total = 0, count = 0;
    for (let i = length; i + length < values.length; i++) {
      total += Math.abs(values[i]! - values[i - length]! - (values[i + length]! - values[i]!));
      count++;
    }
    if (count && total / count <= least * 1.0000001) [best, least] = [length, total / count];
  }
  return least < Infinity ? best : 1;
}

interface Model { readonly alpha: number; readonly beta: number; readonly gamma: number; readonly level: number; readonly trend: number; readonly seasons: readonly number[]; readonly error: number; readonly fitted: readonly number[] }

const average = (values: readonly number[]): number => series.sum(values) / values.length;

// Goes through the values with these weights of what is new for the level, the trend and the seasons.
function smooth(values: readonly number[], length: number, multiply: boolean, alpha: number, beta: number, gamma: number): Model {
  const seasonal = length > 1, last = values.length - 1;
  const seasons = seasonal ? seasonsOf(values, length, multiply) : [multiply ? 1 : 0];
  let trend = seasonal ? average(values.slice(length, 2 * length).map((value, i) => value - values[i]!)) / length : (values[last]! - values[0]!) / last;
  let level = multiply ? values[0]! / seasons[0]! : values[0]! - seasons[0]!;
  const fitted: number[] = [values[0]!];
  let error = 0;
  for (let i = 1; i < values.length; i++) {
    const at = i % length, season = seasons[at]!, base = level + trend, value = values[i]!;
    const forecast = multiply ? base * season : base + season;
    fitted.push(forecast);
    error += (value - forecast) ** 2;
    const next = alpha * (multiply ? value / season : value - season) + (1 - alpha) * base;
    trend = beta * (next - level) + (1 - beta) * trend;
    if (seasonal) seasons[at] = gamma * (multiply ? value / next : value - next) + (1 - gamma) * season;
    level = next;
  }
  return { alpha, beta, gamma, level, trend, seasons, error: error / last, fitted };
}

// How far each time of a season is off the average of its season.
function seasonsOf(values: readonly number[], length: number, multiply: boolean): number[] {
  const averages = Array.from({ length: Math.floor(values.length / length) }, (_, k) => average(values.slice(k * length, (k + 1) * length)));
  return Array.from({ length }, (_, i) => average(averages.map((middle, k) => (multiply ? values[k * length + i]! / middle : values[k * length + i]! - middle))));
}

// The best model with a weight from 0 to 1, by halving to the better side until the weight is known to a thousandth. Others
// do it like this as well, and what is found depends on the way there.
function best(modelWith: (weight: number) => Model): Model {
  let low = { at: 0, model: modelWith(0) }, high = { at: 1, model: modelWith(1) }, middle = { at: 0.5, model: modelWith(0.5) };
  while (high.at - middle.at > 0.001) {
    if (high.model.error > low.model.error) high = middle;
    else low = middle;
    const at = (low.at + high.at) / 2;
    middle = { at, model: modelWith(at) };
  }
  return [low, high].reduce((least, one) => (one.model.error < least.error ? one.model : least), middle.model);
}
const bestModel = (values: readonly number[], length: number, multiply: boolean): Model =>
  best((alpha) => best((beta) => (length > 1 ? best((gamma) => smooth(values, length, multiply, alpha, beta, gamma)) : smooth(values, length, multiply, alpha, beta, 0))));

interface Forecast { readonly timeline: Timeline; readonly model: Model; readonly length: number; at(steps: number): number }
function forecastOf(values: Matrix, times: Matrix, season = 1, fill = 1, aggregate = 1, multiply = false): Forecast | CellError {
  const timeline = timelineOf(values, times, fill, aggregate);
  if (isError(timeline)) return timeline;
  if (season < 0 || season > 8760) return NUM;
  const length = season === 1 ? seasonOf(timeline.values) : Math.max(1, season); // 1 means: find out. 0: there are none
  if (timeline.values.length < 2 * length && length > 1) return NUM;
  if (multiply && timeline.values.some((value) => value <= 0)) return NUM;
  const model = bestModel(timeline.values, length, multiply), last = timeline.values.length - 1;
  const at = (steps: number): number => {
    const whole = Math.floor(steps), part = steps - whole;
    const ahead = (k: number): number => {
      if (k <= 0) return timeline.values[last + k]!;
      const one = model.seasons[(last + k) % length]!;
      return multiply ? (model.level + k * model.trend) * one : model.level + k * model.trend + one;
    };
    return part ? ahead(whole) * (1 - part) + ahead(whole + 1) * part : ahead(whole);
  };
  return { timeline, model, length, at };
}

const stepsTo = ({ timeline: { start, step, values } }: Forecast, target: number): number => (target - start) / step - (values.length - 1);

const ets = (multiply: boolean) => fn([matrix, matrix, matrix, omittable(integer), omittable(integer), omittable(integer)], (targets, values, times, season, fill, aggregate) => {
  const forecast = forecastOf(values, times, season, fill, aggregate, multiply);
  if (isError(forecast)) return forecast;
  return onlyValue(targets.map((target) => {
    if (typeof target !== 'number') return isError(target) ? target : VALUE;
    const steps = stepsTo(forecast, target);
    return steps < 1 - forecast.timeline.values.length ? NUM : forecast.at(steps);
  }));
});
// How far off a forecast may be with this confidence, growing with every step ahead.
const interval = (multiply: boolean) => fn([matrix, matrix, matrix, omittable(number), omittable(integer), omittable(integer), omittable(integer)],
  (targets, values, times, confidence = 0.95, season, fill, aggregate) => {
    if (confidence <= 0 || confidence >= 1) return NUM;
    const forecast = forecastOf(values, times, season, fill, aggregate, multiply);
    if (isError(forecast)) return forecast;
    const { model: { alpha, beta, gamma, error }, length } = forecast;
    return onlyValue(targets.map((target) => {
      if (typeof target !== 'number') return isError(target) ? target : VALUE;
      const steps = Math.ceil(stepsTo(forecast, target));
      if (steps < 1) return NUM;
      let variance = 1;
      for (let j = 1; j < steps; j++) variance += (alpha * (1 + j * beta) + (length > 1 && j % length === 0 ? gamma * (1 - alpha) : 0)) ** 2;
      return normalQuantile((1 + confidence) / 2) * Math.sqrt(error * variance);
    }));
  });
const statistic = (multiply: boolean) => fn([matrix, matrix, matrix, omittable(integer), omittable(integer), omittable(integer)], (values, times, kinds, season, fill, aggregate) => {
  const forecast = forecastOf(values, times, season, fill, aggregate, multiply);
  if (isError(forecast)) return forecast;
  const { timeline: { values: ys, step }, model } = forecast;
  const count = ys.length, errors = ys.slice(1).map((value, i) => value - model.fitted[i + 1]!);
  const naive = series.sum(ys.slice(1).map((value, i) => Math.abs(value - ys[i]!))) / (count - 1);
  const absolute = series.sum(errors.map(Math.abs)) / errors.length;
  const relative = series.sum(errors.map((error, i) => Math.abs(error) / ((Math.abs(ys[i + 1]!) + Math.abs(model.fitted[i + 1]!)) / 2 || 1))) / errors.length;
  const statistics: readonly Value[] = [model.alpha, model.beta, model.gamma, naive ? absolute / naive : DIV0, relative, absolute, Math.sqrt(model.error), step, forecast.length];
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
  'FORECAST.ETS.SEASONALITY': fn([matrix, matrix, omittable(integer), omittable(integer)], (values, times, fill = 1, aggregate = 1) => {
    const timeline = timelineOf(values, times, fill, aggregate);
    return isError(timeline) ? timeline : seasonOf(timeline.values);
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
