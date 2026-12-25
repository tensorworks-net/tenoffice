// The numbers among the values of cells, and what histograms and box plots make of them: bins and quartiles.
import type { Bins, DataValue, Series } from '../model.ts';
import { bounded } from '../scale.ts';

export const isNumber = (value: DataValue | undefined): value is number => typeof value === 'number' && Number.isFinite(value);

export const asNumber = (value: DataValue | undefined): number => (isNumber(value) ? bounded(value) : 0);
export const numbersOf = (values: readonly DataValue[] | undefined): number[] => (values ?? []).filter(isNumber).map(asNumber);

// ---- bins ----

export interface Bin {
  readonly from: number;                   // -Infinity and Infinity: all that is below and above
  readonly to: number;
  readonly count: number;
}

const MOST_BINS = 500;

const rounded = (value: number, digits: number): number => Number(value.toPrecision(digits));

// Scott's rule, which is Excel's for bins of its own choice.
function usualWidth(values: readonly number[]): number {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const deviation = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(values.length - 1, 1));
  return rounded((3.49 * deviation) / Math.cbrt(values.length), 2);
}

export function binsOf(values: readonly number[], { size, count, underflow, overflow, closed = 'right' }: Bins = {}): Bin[] {
  if (!values.length) return [];
  const sorted = values.toSorted((a, b) => a - b), least = sorted[0]!, most = sorted.at(-1)!;
  const width = usualWidth(values);
  const low = underflow === undefined ? least : underflow === 'auto' ? least + width : underflow;
  const high = Math.max(low, overflow === undefined ? most : overflow === 'auto' ? most - width : overflow);
  const span = high - low, inside = count && count > 0 ? Math.max(count - (underflow === undefined ? 0 : 1) - (overflow === undefined ? 0 : 1), 1) : 0;
  const step = size && size > 0 ? size : (inside ? span / inside : width) || span || 1;
  const steps = Math.min(MOST_BINS, Math.max(span > 0 || (underflow === undefined && overflow === undefined) ? 1 : 0, Math.ceil(span / step - 1e-9)));
  const limits = Array.from({ length: steps + 1 }, (_, i) => rounded(low + i * step, 12));
  if (overflow !== undefined && limits.length > 1) limits[limits.length - 1] = high;
  if (underflow !== undefined) limits.unshift(-Infinity);
  if (overflow !== undefined) limits.push(Infinity);
  const counts = new Array<number>(limits.length - 1).fill(0);
  for (const value of sorted) {
    // The first bin has both of its ends, or with bins closed at the left the last one.
    const at = closed === 'right' ? limits.findIndex((limit) => value <= limit) - 1 : limits.findLastIndex((limit) => value >= limit);
    counts[Math.min(Math.max(at, 0), counts.length - 1)]!++;
  }
  return counts.map((inside, i) => ({ from: limits[i]!, to: limits[i + 1]!, count: inside }));
}

export function binName({ from, to }: Bin, position: number, bins: readonly Bin[], { closed = 'right' }: Bins, text: (value: number) => string): string {
  if (from === -Infinity) return `${closed === 'right' ? '≤' : '<'} ${text(to)}`;
  if (to === Infinity) return `${closed === 'right' ? '>' : '≥'} ${text(from)}`;
  const start = closed === 'left' || position === 0, end = closed === 'right' || position === bins.length - 1;
  return `${start ? '[' : '('}${text(from)}, ${text(to)}${end ? ']' : ')'}`;
}

// ---- quartiles ----

export interface Box {
  readonly low: number;                    // the ends of the whiskers: the last values that are not outliers
  readonly first: number;
  readonly median: number;
  readonly third: number;
  readonly high: number;
  readonly mean: number;
  readonly inner: readonly number[];       // between the ends of the whiskers
  readonly outliers: readonly number[];
}

function quantile(sorted: readonly number[], part: number, method: NonNullable<Series['quartiles']>): number {
  const { length } = sorted, at = method === 'inclusive' ? part * (length - 1) : Math.min(Math.max(part * (length + 1) - 1, 0), length - 1);
  const low = Math.floor(at), high = Math.min(low + 1, length - 1);
  return sorted[low]! + (sorted[high]! - sorted[low]!) * (at - low);
}

const WHISKER = 1.5;                       // of the distance between the quartiles

export function boxOf(values: readonly number[], method: Series['quartiles'] = 'exclusive'): Box | undefined {
  if (!values.length) return undefined;
  const sorted = values.toSorted((a, b) => a - b), [first, median, third] = [0.25, 0.5, 0.75].map((part) => quantile(sorted, part, method)) as [number, number, number];
  const reach = WHISKER * (third - first), isInner = (value: number): boolean => value >= first - reach && value <= third + reach, inner = sorted.filter(isInner);
  return {
    first, median, third, low: Math.min(inner[0] ?? first, first), high: Math.max(inner.at(-1) ?? third, third), inner,
    mean: sorted.reduce((sum, value) => sum + value, 0) / sorted.length, outliers: sorted.filter((value) => !isInner(value)),
  };
}
