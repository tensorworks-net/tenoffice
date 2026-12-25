// How far error bars reach from their points.
import type { ChartData, ErrorBars } from '../model.ts';
import { bounded } from '../scale.ts';
import { isXY, type PointView, type SeriesView } from './data.ts';
import { asNumber } from './statistics.ts';

export interface ErrorSpan {
  readonly point: PointView;
  readonly from: number;
  readonly to: number;
}

export const isAcross = ({ direction }: ErrorBars, { plot: { plot } }: SeriesView): boolean => direction === 'x' && isXY(plot);

export function errorSpans(bars: ErrorBars, view: SeriesView): ErrorSpan[] {
  const across = isAcross(bars, view), values = view.points.map((point) => (across ? point.at : point.value));
  const count = values.length, mean = values.reduce((sum, value) => sum + value, 0) / (count || 1);
  const deviation = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(count - 1, 1));
  const { value = 1, amount, type } = bars;
  const reach = (data: ChartData | undefined, index: number): number => // one value holds for all
    Math.abs(asNumber(data?.values.length === 1 ? data.values[0] : data?.values[index]));
  return view.points.map((point, i) => {
    // Excel puts standard deviations around the mean of all, not around each point.
    const middle = amount === 'deviation' && !across ? mean : across ? point.at : point.to;
    const size = amount === 'fixed' ? value : amount === 'percentage' ? (Math.abs(values[i]!) * value) / 100 : amount === 'deviation' ? value * deviation : deviation / Math.sqrt(count || 1);
    const [minus, plus] = amount === 'custom' ? [reach(bars.minus, point.index), reach(bars.plus, point.index)] : [size, size];
    return { point, from: type === 'plus' ? middle : bounded(middle - minus), to: type === 'minus' ? middle : bounded(middle + plus) };
  });
}
