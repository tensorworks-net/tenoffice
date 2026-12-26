// Trendlines: the curves fitted to a series, their equations and how well they fit.
import type { Trendline } from '../model.ts';
import type { Point } from '../../drawing/geometry/path.ts';
import { rangeOf } from '../scale.ts';
import { GENERAL, numberText } from './number.ts';
import type { ChartEnvironment } from './environment.ts';

const NAMES = { linear: 'Linear', exponential: 'Expon.', logarithmic: 'Log.', power: 'Power', polynomial: 'Poly.' } as const;

export function trendlineName({ name, type, period = 2 }: Trendline, series: string): string {
  return name || `${type === 'movingAverage' ? `${period} per. Mov. Avg.` : NAMES[type]} (${series})`;
}

export interface Trend {
  readonly points: readonly Point[];       // of the line, in the axes' values
  readonly curved: boolean;
  readonly terms?: readonly Term[];        // of the equation: y = the sum of them
  readonly rSquared?: number;
}

// A number times something: 'x', 'x²', 'ln(x)', or in one piece 'e^0.5x' and 'x^2.1'.
interface Term {
  readonly factor: number;
  readonly of: string;
  readonly power?: number | string;        // shown raised, behind `of`: a number in the format of the others, a text as it is
  readonly powerOf?: string;               // and what follows it there
}

const STEPS = 100;

export function trendOf(line: Trendline, data: readonly Point[]): Trend | undefined {
  if (line.type === 'movingAverage') {
    const period = Math.max(2, Math.round(line.period ?? 2)), points: Point[] = [];
    for (let i = period - 1; i < data.length; i++) {
      points.push([data[i]![0], data.slice(i - period + 1, i + 1).reduce((sum, [, y]) => sum + y, 0) / period]);
    }
    return points.length > 1 ? { points, curved: false } : undefined;
  }
  const model = MODELS[line.type](line, data);
  if (!model || data.length < 2) return undefined;
  const { min, max } = rangeOf(data.map(([x]) => x)) ?? { min: 0, max: 0 }, from = min - (line.backward ?? 0), to = max + (line.forward ?? 0);
  const straight = line.type === 'linear', steps = straight ? 1 : STEPS;
  const points = Array.from({ length: steps + 1 }, (_, i): Point => {
    const x = from + ((to - from) * i) / steps;
    return [x, model.at(x)];
  }).filter(([, y]) => Number.isFinite(y));
  return { points, curved: !straight, terms: model.terms, rSquared: model.rSquared };
}

interface Model {
  readonly terms: readonly Term[];
  readonly rSquared: number;
  at(x: number): number;
}

const MODELS: Readonly<Record<Exclude<Trendline['type'], 'movingAverage'>, (line: Trendline, data: readonly Point[]) => Model | undefined>> = {
  linear: ({ intercept }, data) => polynomial(data, 1, intercept),
  polynomial: ({ intercept, order = 2 }, data) => polynomial(data, Math.min(Math.max(Math.round(order), 2), 6), intercept),
  logarithmic(_, data) {
    if (data.some(([x]) => x <= 0)) return undefined;
    const fit = leastSquares(data.map(([x, y]) => [Math.log(x), y]), 1);
    if (!fit) return undefined;
    const [b, a] = fit.factors as [number, number];
    return { terms: [{ factor: a, of: 'ln(x)' }, { factor: b, of: '' }], rSquared: fit.rSquared, at: (x) => a * Math.log(x) + b };
  },
  // These two are straight lines through logarithms, and R² is that of those.
  exponential({ intercept }, data) {
    if (data.some(([, y]) => y <= 0)) return undefined;
    const fit = leastSquares(data.map(([x, y]) => [x, Math.log(y)]), 1, intercept !== undefined && intercept > 0 ? Math.log(intercept) : undefined);
    if (!fit) return undefined;
    const [b, a] = fit.factors as [number, number], c = Math.exp(b);
    return { terms: [{ factor: c, of: 'e', power: a, powerOf: 'x' }], rSquared: fit.rSquared, at: (x) => c * Math.exp(a * x) };
  },
  power(_, data) {
    if (data.some(([x, y]) => x <= 0 || y <= 0)) return undefined;
    const fit = leastSquares(data.map(([x, y]) => [Math.log(x), Math.log(y)]), 1);
    if (!fit) return undefined;
    const [b, a] = fit.factors as [number, number], c = Math.exp(b);
    return { terms: [{ factor: c, of: 'x', power: a }], rSquared: fit.rSquared, at: (x) => c * x ** a };
  },
};

function polynomial(data: readonly Point[], order: number, intercept: number | undefined): Model | undefined {
  const fit = leastSquares(data, Math.min(order, data.length - (intercept === undefined ? 1 : 0)), intercept);
  if (!fit) return undefined;
  const { factors, rSquared, at } = fit;
  const terms = factors.map((factor, power): Term => ({ factor, of: power ? 'x' : '', ...(power > 1 && { power: String(power) }) })).toReversed();
  return { terms, rSquared, at };
}

interface Fit {
  readonly factors: number[];              // from the constant up
  readonly rSquared: number;
  at(x: number): number;                   // more exact than what the factors give
}

// The polynomial that fits best. x is moved to its middle and scaled first, or dates
// and years would lose all their digits when raised to the sixth power.
function leastSquares(data: readonly Point[], order: number, constant?: number): Fit | undefined {
  if (data.length < 2 || order < 1) return undefined;
  const xs = data.map(([x]) => x), center = constant === undefined ? xs.reduce((sum, x) => sum + x, 0) / xs.length : 0;
  const scale = xs.reduce((most, x) => Math.max(most, Math.abs(x - center)), 0) || 1, first = constant === undefined ? 0 : 1, size = order + 1 - first;
  const rows = Array.from({ length: size }, () => new Float64Array(size + 1));
  for (const [x, y] of data) {
    const u = (x - center) / scale, rest = y - (constant ?? 0);
    for (let i = 0; i < size; i++) {
      for (let j = 0; j < size; j++) rows[i]![j]! += u ** (i + first) * u ** (j + first);
      rows[i]![size]! += u ** (i + first) * rest;
    }
  }
  const solved = solve(rows);
  if (!solved) return undefined;
  const fitted = [...(constant === undefined ? [] : [constant]), ...solved], scaled = fitted.map((factor, power) => factor / scale ** power);
  // Back from powers of (x - center) to powers of x, by Horner's scheme.
  const factors = scaled.reduceRight<number[]>((sum, factor) => {
    const next = [0, ...sum];
    sum.forEach((value, i) => { next[i]! -= value * center; });
    next[0]! += factor;
    return next;
  }, []).slice(0, order + 1);
  const at = (x: number): number => fitted.reduceRight((sum, factor) => sum * ((x - center) / scale) + factor, 0);
  const mean = data.reduce((sum, [, y]) => sum + y, 0) / data.length;
  const residual = data.reduce((sum, [x, y]) => sum + (y - at(x)) ** 2, 0);
  const total = data.reduce((sum, [, y]) => sum + (constant === undefined ? y - mean : y) ** 2, 0); // through a given point, Excel compares with zero
  return { factors, at, rSquared: total ? 1 - residual / total : 1 };
}

function solve(rows: Float64Array[]): number[] | undefined {
  const size = rows.length;
  for (let column = 0; column < size; column++) {
    let best = column;
    for (let row = column + 1; row < size; row++) if (Math.abs(rows[row]![column]!) > Math.abs(rows[best]![column]!)) best = row;
    [rows[column], rows[best]] = [rows[best]!, rows[column]!];
    const pivot = rows[column]!;
    if (Math.abs(pivot[column]!) < 1e-13) return undefined;
    for (let row = 0; row < size; row++) {
      if (row === column) continue;
      const by = rows[row]![column]! / pivot[column]!;
      for (let i = column; i <= size; i++) rows[row]![i]! -= by * pivot[i]!;
    }
  }
  return rows.map((row, i) => row[size]! / row[i]!);
}

// ---- the equation ----

export interface EquationPart {
  readonly text: string;
  readonly raised?: boolean;
}

export function equationParts({ terms = [] }: Trend, format: string | undefined, environment: Pick<ChartEnvironment, 'formatNumber'>): EquationPart[] {
  const shown = (value: number): string => (format && format !== GENERAL ? numberText(value, format, environment) : fiveDigits(value));
  const parts: EquationPart[] = [{ text: 'y = ' }];
  let begun = false;
  for (const { factor, of, power, powerOf = '' } of terms) {
    const text = shown(Math.abs(factor));
    if (Number(text) === 0 && begun) continue;
    parts.push({ text: `${begun ? (factor < 0 ? ' - ' : ' + ') : factor < 0 ? '-' : ''}${text === '1' && of ? '' : text}${of}` });
    if (power !== undefined) parts.push({ text: `${typeof power === 'string' ? power : shown(power)}${powerOf}`, raised: true });
    begun = true;
  }
  return parts;
}

export const rSquaredText = ({ rSquared = 0 }: Trend, format: string | undefined, environment: Pick<ChartEnvironment, 'formatNumber'>): string =>
  `R² = ${format && format !== GENERAL ? numberText(rSquared, format, environment) : String(Number(rSquared.toFixed(4)))}`;

// As much as General has room for in a trendline's label.
function fiveDigits(value: number): string {
  const size = Math.abs(value);
  if (size !== 0 && (size >= 1e5 || size < 1e-4)) return value.toExponential(0).replace(/e([+-])(\d)$/, 'E$10$2').replace('e', 'E');
  return String(size >= 1 ? Number(value.toPrecision(5)) : Number(value.toFixed(4)));
}
