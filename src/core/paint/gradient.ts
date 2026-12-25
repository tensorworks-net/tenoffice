// What the backends need to know of gradients that they cannot leave to their platform.
import type { Rgba } from '../color.ts';
import type { GradientPaint, GradientStop, Paint, Rect } from './scene.ts';

const NOTHING: Rgba = [0, 0, 0, 0];

const within = (most: number, value: number): number => Math.min(most, Math.max(0, value || 0));

// Stops in order and within 0–1. A gradient that has no extent, or one that cannot be, or but one color, is that color.
export function simplified(paint: Paint): Paint {
  if (paint.type === 'solid' || paint.type === 'pattern') return paint;
  const stops = paint.stops.map(({ at, color: [red, green, blue, alpha] }) => ({ at: within(1, at), color: [within(255, red), within(255, green), within(255, blue), within(1, alpha)] as const })).sort((a, b) => a.at - b.at);
  const last = stops.at(-1);
  return stops.length < 2 || isPoint(paint) ? { type: 'solid', color: last?.color ?? NOTHING } : { ...paint, stops };
}

function isPoint(paint: GradientPaint): boolean {
  switch (paint.type) {
    case 'linear': return !(isFinite([...paint.from, ...paint.to]) && (paint.from[0] !== paint.to[0] || paint.from[1] !== paint.to[1]));
    case 'radial': return !(paint.radius > 0 && isFinite([paint.radius, ...paint.center, ...paint.focus ?? []]));
    case 'box': return !(paint.bounds.width > 0 && paint.bounds.height > 0 && isFinite([...Object.values(paint.bounds), ...Object.values(paint.focus)]));
  }
}

const isFinite = (values: readonly number[]): boolean => values.every(Number.isFinite);

// The color at a place, with stops as `simplified` gives them.
export function colorAt(stops: readonly GradientStop[], at: number): Rgba {
  let before = stops[0]!;
  if (at <= before.at) return before.color;
  for (const stop of stops) {
    if (at < stop.at) {
      const part = (at - before.at) / (stop.at - before.at);
      return before.color.map((value, i) => value + (stop.color[i]! - value) * part) as unknown as Rgba;
    }
    before = stop;
  }
  return before.color;
}

// How far a point is from the focus of a box gradient (0) to its bounds (1).
export function boxFraction(bounds: Rect, focus: Rect, x: number, y: number): number {
  const right = focus.x + focus.width, bottom = focus.y + focus.height;
  const sides = [
    (focus.x - x) / (focus.x - bounds.x), (x - right) / (bounds.x + bounds.width - right),
    (focus.y - y) / (focus.y - bounds.y), (y - bottom) / (bounds.y + bounds.height - bottom),
  ];
  return sides.reduce((most, side) => (side > most && Number.isFinite(side) ? side : most), 0);
}

// Whether the paint covers what is under it wherever it goes.
export const isOpaque = (paint: Paint): boolean =>
  paint.type === 'solid' ? paint.color[3] >= 1 : paint.type !== 'pattern' && paint.stops.every(({ color }) => color[3] >= 1);
