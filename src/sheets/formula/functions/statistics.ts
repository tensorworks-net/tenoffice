// Statistics on lists of numbers: averages, ranks, how lists go together, regressions. Distributions are elsewhere.
import type { CellError } from '../../model.ts';
import { arrayNumbers, type At, dereference, firstCell, type Functions, fn, floored, integer, list, logical, matrix, number, numbers, numbersA, omittable, optional, type Param, raw, sortedNumbers, totals, variadic, variadicAt, present, severalCells } from '../signature.ts';
import { toNumber } from '../coerce.ts';
import { columnCounts } from '../totals.ts';
import { DIV0, eachPair, isError, Matrix, NA, NUM, REF, Reference, type Result, VALUE, type Value } from '../values.ts';
import { type Grid, numbersOf, transpose } from './linear.ts';
import { fit } from './regression.ts';
import * as series from './series.ts';

const of = (summary: (list: readonly number[]) => Result) => variadic([], numbers, (...lists) => summary(lists.length === 1 ? lists[0]! : lists.flat()));
const ofLists = (summary: (list: readonly number[]) => Result) => variadic([], list, (...lists) => summary(lists.flat()));
const ofA = (summary: (list: readonly number[]) => Result) => variadic([], numbersA(summary === series.mean), (...lists) => summary(lists.flat()));
const deviation = (sample: boolean) => (list: readonly number[]) => series.deviation(list, sample);
const variance = (sample: boolean) => (list: readonly number[]) => series.variance(list, sample);

// The largest or smallest of no numbers is 0.
const finite = (value: number): number => (Number.isFinite(value) ? value : 0);

// ---- two lists ----

// The pairs in which both are numbers. Errors count, whatever is next to them.
export function pairsOf(xs: Matrix, ys: Matrix): { readonly x: number[]; readonly y: number[] } | CellError {
  if (xs.size !== ys.size) return NA;
  const x: number[] = [], y: number[] = [];
  let failure: CellError | undefined;
  eachPair(xs, ys, (a, b) => {
    if (isError(a) || isError(b)) failure ??= isError(a) ? a : (b as CellError);
    else if (typeof a === 'number' && typeof b === 'number') {
      x.push(a);
      y.push(b);
    }
  });
  return failure ?? { x, y };
}

interface Moments { readonly count: number; readonly meanX: number; readonly meanY: number; readonly xx: number; readonly yy: number; readonly xy: number }
function moments({ x, y }: { readonly x: readonly number[]; readonly y: readonly number[] }): Moments {
  const count = x.length, meanX = series.sum(x) / count, meanY = series.sum(y) / count;
  let xx = 0, yy = 0, xy = 0;
  for (let i = 0; i < count; i++) {
    const dx = x[i]! - meanX, dy = y[i]! - meanY;
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }
  return { count, meanX, meanY, xx, yy, xy };
}
const together = (least: number, summary: (m: Moments) => number | CellError) => fn([severalCells, severalCells], (ys, xs) => {
  const pairs = pairsOf(xs, ys);
  return isError(pairs) ? pairs : pairs.x.length < least ? DIV0 : summary(moments(pairs));
});
const over = (a: number, b: number): number | CellError => (b === 0 ? DIV0 : a / b);
const correlation = ({ xx, yy, xy }: Moments): number | CellError => (xx === 0 || yy === 0 ? DIV0 : Math.max(-1, Math.min(1, xy / Math.sqrt(xx * yy))));
const forecast = fn([number, severalCells, severalCells], (x, ys, xs) => {
  const pairs = pairsOf(xs, ys);
  if (isError(pairs)) return pairs;
  const { count, meanX, meanY, xx, xy } = moments(pairs);
  return !count || xx === 0 ? DIV0 : meanY + (xy / xx) * (x - meanX);
});

// ---- regressions ----

interface Data { readonly ys: number[]; readonly xs: Grid; readonly variables: number; readonly down: boolean }

// The known values, one row for each. Where the ys are a row, the variables are rows too.
function dataOf(ys: Matrix, xs: Matrix | undefined, logarithmic: boolean): Data | CellError {
  const fits = !xs || (ys.columns === 1 && xs.rows === ys.rows) || (ys.rows === 1 && xs.columns === ys.columns) || (xs.rows === ys.rows && xs.columns === ys.columns);
  if (!fits) return REF;
  const known = numbersOf(ys.stored()), given = xs && numbersOf(xs.stored());
  if (isError(known) || isError(given)) return VALUE; // whatever the error was
  let list = known.flat();
  if (logarithmic) {
    if (list.some((value) => value <= 0)) return NUM;
    list = list.map(Math.log);
  }
  if (!given) return { ys: list, xs: list.map((_, i) => [i + 1]), variables: 1, down: ys.columns === 1 };
  const down = ys.columns === 1 && given.length === list.length, across = !down && ys.rows === 1 && given[0]!.length === list.length;
  if (!down && !across) {
    const alike = given.length === known.length && given[0]!.length === known[0]!.length;
    return alike ? { ys: list, xs: given.flat().map((x) => [x]), variables: 1, down: false } : REF;
  }
  const rows = down ? given : transpose(given);
  return { ys: list, xs: rows, variables: rows[0]!.length, down };
}

const regression = (logarithmic: boolean) => fn([matrix, omittable(matrix), omittable(firstCell(logical)), omittable(firstCell(logical))], (ys, xs, constant = true, details = false) => {
  const data = dataOf(ys, xs, logarithmic);
  if (isError(data)) return data;
  const { factors, errors, residual, explained, freedom } = fit(data.ys, data.xs, constant);
  // The last variable comes first.
  const order = [...Array(data.variables).keys()].reverse();
  const finish = (value: number): number => (logarithmic ? Math.exp(value) : value);
  const first: Value[] = [...order.map((i) => finish(factors[i]!)), finish(factors[data.variables]!)];
  if (!details) return Matrix.row(first);
  const spread = freedom > 0 ? Math.sqrt(residual / freedom) : 0;
  return Matrix.from([
    first,
    [...order.map((i) => errors[i]!), constant ? errors[data.variables]! : NA],
    [explained + residual === 0 ? 1 : explained / (explained + residual), spread],
    [residual === 0 || freedom <= 0 ? NUM : explained / (data.ys.length - freedom - (constant ? 1 : 0)) / (residual / freedom), freedom],
    [explained, residual],
  ]);
});

const prediction = (logarithmic: boolean) => fn([matrix, omittable(matrix), omittable(matrix), omittable(firstCell(logical))], (ys, xs, wanted = xs, constant = true) => {
  const data = dataOf(ys, xs, logarithmic);
  if (isError(data)) return data;
  const { factors } = fit(data.ys, data.xs, constant);
  const at = (row: readonly number[]): Value => {
    const line = row.reduce((total, x, i) => total + x * factors[i]!, factors[data.variables]!), value = logarithmic ? Math.exp(line) : line;
    return Number.isFinite(value) ? value : NUM;
  };
  if (!wanted) return Matrix.build(ys.rows, ys.columns, (row, column) => at([row * ys.columns + column + 1]));
  const news = numbersOf(wanted.stored());
  if (isError(news)) return news;
  if (data.variables === 1) return Matrix.from(news.map((row) => row.map((x) => at([x]))));
  if ((data.down ? wanted.columns : wanted.rows) !== data.variables) return REF;
  return data.down ? Matrix.column(news.map(at)) : Matrix.row(transpose(news).map(at));
});

// ---- ranks ----

const rank = (average: boolean) => fn([number, sortedNumbers, optional(logical)], (value, sorted, ascending = false) => {
  const below = series.countBelow(sorted, value), upTo = series.countBelow(sorted, value, true), same = upTo - below;
  if (!same) return NA;
  const before = ascending ? below : sorted.length - upTo;
  return before + 1 + (average ? (same - 1) / 2 : 0);
});

const percentRank = (exclusive: boolean) => fn([sortedNumbers, number, omittable(integer)], (sorted, value, digits = 3) => {
  if (!sorted.length || value < sorted[0]! || value > sorted.at(-1)!) return NA;
  if (sorted.length === 1) return 1;
  if (digits < 1) return NUM;
  const at = series.countBelow(sorted, value), below = at - 1;
  let place = at;
  if (sorted[at] !== value) place = below + (value - sorted[below]!) / (sorted[at]! - sorted[below]!);
  const share = exclusive ? (place + 1) / (sorted.length + 1) : place / (sorted.length - 1);
  const scale = 10 ** digits;
  if (!Number.isFinite(scale)) return DIV0;
  return Math.floor(Number((share * scale).toPrecision(14))) / scale;
});

function skewness(list: readonly number[], population: boolean): number | CellError {
  const count = list.length, spread = series.deviation(list, !population);
  if (count < 3 || typeof spread !== 'number' || spread === 0) return DIV0;
  const middle = series.sum(list) / count;
  const cubes = list.reduce((total, value) => total + ((value - middle) / spread) ** 3, 0);
  return population ? cubes / count : (cubes * count) / ((count - 1) * (count - 2));
}
function kurtosis(list: readonly number[]): number | CellError {
  const n = list.length, spread = series.deviation(list);
  if (n < 4 || typeof spread !== 'number' || spread === 0) return DIV0;
  const middle = series.sum(list) / n;
  const fourths = list.reduce((total, value) => total + ((value - middle) / spread) ** 4, 0);
  return (fourths * n * (n + 1)) / ((n - 1) * (n - 2) * (n - 3)) - (3 * (n - 1) ** 2) / ((n - 2) * (n - 3));
}

const covariance = (sample: boolean) => together(sample ? 2 : 1, ({ xy, count }) => xy / (sample ? count - 1 : count));
const nth = (pick: (list: readonly number[], n: number) => number | CellError) => fn([sortedNumbers, number], pick);

function counted(arg: Result, at: At, all: boolean): number {
  // Text and logical values passed directly have different rules from values in a range.
  if (typeof arg !== 'object' || arg === null) return all || typeof toNumber(arg ?? null, at.book.date1904) === 'number' ? 1 : 0;
  const accepts = all ? (value: Value) => value !== null : (value: Value) => typeof value === 'number';
  let count = 0;
  if (arg instanceof Reference) {
    for (const area of arg.areas) {
      const known = columnCounts(at.book, area);
      if (known) count += all ? known.occupied : known.count;
      else at.book.each(area, (value) => { if (accepts(value)) count++; });
    }
  } else if (arg instanceof Matrix) {
    if (accepts(arg.rest)) count = arg.size - arg.values.length;
    for (const value of arg.values) if (accepts(value)) count++;
  } else if (all && isError(arg)) count = 1;
  return count;
}

export const functions: Functions = {
  AVERAGE: variadic([], totals, (...all) => {
    const count = all.reduce((total, one) => total + one.count, 0);
    return count ? all.reduce((total, one) => total + one.sum, 0) / count : DIV0;
  }),
  AVERAGEA: ofA(series.mean),
  COUNT: variadicAt([], raw, (at, ...args) => args.reduce<number>((count, arg) => count + counted(arg, at, false), 0)),
  COUNTA: variadicAt([], raw, (at, ...args) => args.reduce<number>((count, arg) => count + counted(arg, at, true), 0)),
  MAX: variadic([], totals, (...all) => finite(all.reduce((best, { greatest }) => Math.max(best, greatest), -Infinity))),
  MIN: variadic([], totals, (...all) => finite(all.reduce((best, { least }) => Math.min(best, least), Infinity))),
  MAXA: ofA(series.largest),
  MINA: ofA(series.smallest),
  MEDIAN: of(series.median),
  MODE: ofLists(series.mode),
  'MODE.SNGL': ofLists(series.mode),
  'MODE.MULT': ofLists((list) => {
    const found = series.modes(list);
    return found.length ? Matrix.column(found) : NA;
  }),
  GEOMEAN: of((list) => (!list.length || list.some((value) => value <= 0) ? NUM : Math.exp(series.sum(list.map(Math.log)) / list.length))),
  HARMEAN: of((list) => (!list.length ? NA : list.some((value) => value <= 0) ? NUM : list.length / series.sum(list.map((value) => 1 / value)))),
  AVEDEV: of((list) => {
    const middle = series.mean(list);
    return typeof middle === 'number' ? series.sum(list.map((value) => Math.abs(value - middle))) / list.length : NUM;
  }),
  DEVSQ: of((list) => (list.length ? series.squares(list) : NUM)),
  STDEV: of(deviation(true)),
  'STDEV.S': of(deviation(true)),
  STDEVP: of(deviation(false)),
  'STDEV.P': of(deviation(false)),
  STDEVA: ofA(deviation(true)),
  STDEVPA: ofA(deviation(false)),
  VAR: of(variance(true)),
  'VAR.S': of(variance(true)),
  VARP: of(variance(false)),
  'VAR.P': of(variance(false)),
  VARA: ofA(variance(true)),
  VARPA: ofA(variance(false)),
  SKEW: of((list) => skewness(list, false)),
  'SKEW.P': of((list) => skewness(list, true)),
  SKEWP: of((list) => skewness(list, true)),
  KURT: of(kurtosis),

  LARGE: nth(series.nthLargest),
  SMALL: nth(series.nthSmallest),
  PERCENTILE: nth(series.percentile),
  'PERCENTILE.INC': nth(series.percentile),
  'PERCENTILE.EXC': nth((list, k) => (k <= 0 || k >= 1 ? NUM : series.percentile(list, k, true))),
  QUARTILE: nth(series.quartile),
  'QUARTILE.INC': nth(series.quartile),
  'QUARTILE.EXC': nth((list, k) => series.quartile(list, k, true)),
  PERCENTRANK: percentRank(false),
  'PERCENTRANK.INC': percentRank(false),
  'PERCENTRANK.EXC': percentRank(true),
  RANK: rank(false),
  'RANK.EQ': rank(false),
  'RANK.AVG': rank(true),
  TRIMMEAN: fn([numbers, number], (list, share) => {
    if (!list.length || share < 0 || share >= 1) return NUM;
    const cut = Math.floor((list.length * share) / 2 + 1e-12);
    return series.mean(series.ascending(list).slice(cut, list.length - cut));
  }),
  FREQUENCY: fn([list, present(matrix)], (counted, given) => {
    const limits: number[] = [];
    for (let row = 0; row < given.rows; row++) {
      for (let column = 0; column < given.columns; column++) {
        const limit = given.at(row, column);
        if (typeof limit === 'number') limits.push(limit); // empty cells, text and errors are none
      }
    }
    if (!limits.length) limits.push(0);
    // The counts go where the limits are, in the order these were given in; of several the same, the first has it.
    const order = limits.map((limit, i) => [limit, i] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const counts = new Array<number>(limits.length + 1).fill(0);
    let bin = 0;
    for (const value of series.ascending(counted)) {
      while (bin < order.length && value > order[bin]![0]) bin++;
      counts[order[bin]?.[1] ?? limits.length]!++;
    }
    return Matrix.column(counts);
  }),
  STANDARDIZE: fn([number, number, number], (x, middle, spread) => (spread <= 0 ? NUM : (x - middle) / spread)),
  FISHER: fn([number], (x) => (Math.abs(x) >= 1 ? NUM : Math.atanh(x))),
  FISHERINV: fn([number], (x) => {
    // The rounded exponential can be exactly one for a small nonzero argument.
    const e = Math.exp(2 * x);
    return e === Infinity ? 1 : (e - 1) / (e + 1);
  }),
  PERMUT: fn([floored, floored], (n, k) => {
    if (n < 0 || n > series.MOST_TRIALS || k < 0 || k > n) return NUM;
    let result = 1;
    for (let i = 0; i < k && Number.isFinite(result); i++) result *= n - i;
    return result;
  }),
  PERMUTATIONA: fn([floored, integer], (n, k) => (n < 0 || n > series.MOST_TRIALS || k < 0 ? NUM : n ** k)),
  PROB: fn([severalCells, severalCells, number, omittable(number)], (xs, shares, low, high = low) => {
    const pairs = pairsOf(xs, shares);
    if (isError(pairs)) return pairs;
    if (!pairs.y.length) return DIV0;
    const total = series.sum(pairs.y);
    if (pairs.y.some((share) => share < 0 || share > 1) || Math.abs(total - 1) > 1e-7) return NUM;
    return pairs.x.reduce((sum, x, i) => (x >= low && x <= high ? sum + pairs.y[i]! : sum), 0);
  }),

  CORREL: together(2, correlation),
  PEARSON: together(2, correlation),
  RSQ: together(2, ({ xx, yy, xy }) => (xx === 0 || yy === 0 ? DIV0 : (xy * xy) / (xx * yy))),
  COVAR: covariance(false),
  'COVARIANCE.P': covariance(false),
  'COVARIANCE.S': covariance(true),
  SLOPE: together(2, ({ xx, xy }) => over(xy, xx)),
  INTERCEPT: together(2, ({ xx, xy, meanX, meanY }) => (xx === 0 ? DIV0 : meanY - (xy / xx) * meanX)),
  STEYX: together(3, ({ xx, yy, xy, count }) => (xx === 0 ? DIV0 : Math.sqrt(Math.max(0, yy - (xy * xy) / xx) / (count - 2)))),
  FORECAST: forecast,
  'FORECAST.LINEAR': forecast,
  LINEST: regression(false),
  LOGEST: regression(true),
  TREND: prediction(false),
  GROWTH: prediction(true),
};
