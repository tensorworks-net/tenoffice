// Pies with some of their slices taken apart, into a second pie or a bar.
import type { Plot } from './model.ts';

interface Amount { readonly index: number; readonly value: number }

// The points that go there: the last third, or those that were asked for.
export function secondPoints<P extends Amount>({ splitBy = 'auto', splitAt, splitPoints = [] }: Plot, points: readonly P[]): P[] {
  switch (splitBy) {
    case 'value': return points.filter(({ value }) => value < (splitAt ?? 0));
    case 'percent': { const total = points.reduce((sum, { value }) => sum + Math.abs(value), 0); return points.filter(({ value }) => (total ? (100 * value) / total : 0) < (splitAt ?? 10)); }
    case 'custom': { const chosen = new Set(splitPoints); return points.filter(({ index }) => chosen.has(index)); }
    default: { const count = splitBy === 'position' && splitAt !== undefined ? Math.round(splitAt) : Math.ceil(points.length / 3); return count > 0 ? points.slice(-count) : []; }
  }
}
