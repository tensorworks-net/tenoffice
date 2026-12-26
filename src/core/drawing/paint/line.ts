// Strokes from lines: width, dashes, caps and joins. What a plain stroke cannot do, arrowheads and lines made of
// several, is in outline.ts.
import { entryOf } from '../../entries.ts';
import { DEFAULT_LINE_WIDTH } from '../geometry/reach.ts';
import type { Line } from '../model.ts';
import type { Rect, Stroke } from '../../paint/scene.ts';
import type { PaintEnvironment } from './environment.ts';
import { fillPaint } from './fill.ts';

// Dash, gap, dash, gap…, as multiples of the line's width.
export const DASHES: Readonly<Record<string, readonly number[]>> = {
  dot: [1, 3], dash: [4, 3], lgDash: [8, 3], dashDot: [4, 3, 1, 3], lgDashDot: [8, 3, 1, 3], lgDashDotDot: [8, 3, 1, 3, 1, 3],
  sysDash: [3, 1], sysDot: [1, 1], sysDashDot: [3, 1, 1, 1], sysDashDotDot: [3, 1, 1, 1, 1, 1],
};

const THINNEST = 0.1;                      // points: what is less would not be seen, and Office draws it as thin as the device can

// Undefined if there is no line: one without a fill is not drawn. Fills other than plain colors need the shape's box.
export function lineStroke(line: Line | undefined, environment: PaintEnvironment, box?: Rect, rotation = 0): Stroke | undefined {
  if (!line?.fill) return undefined;
  const fill = !box && line.fill.type === 'gradient' && line.fill.stops[0] ? ({ type: 'solid', color: line.fill.stops[0].color } as const) : line.fill;
  const paint = fillPaint(fill, box ?? { x: 0, y: 0, width: 1, height: 1 }, environment, rotation);
  if (!paint) return undefined;
  const { width: asked = DEFAULT_LINE_WIDTH } = line, width = asked < THINNEST ? 0 : asked;
  const dash = lineDash(line, width);
  return {
    paint, width,
    ...(line.cap && line.cap !== 'flat' && { cap: line.cap }),
    join: line.join ?? 'round',
    ...(line.miterLimit !== undefined && line.join === 'miter' && { miterLimit: line.miterLimit }),
    ...(dash && { dash }),
  };
}

// Caps are part of a dash here, while a stroke adds them to it.
function lineDash(line: Line, width: number): readonly number[] | undefined {
  const pattern = typeof line.dash === 'string' ? entryOf(DASHES, line.dash) : line.dash;
  if (!pattern?.length || pattern.every((length) => length === 0)) return undefined;
  const cap = line.cap && line.cap !== 'flat' ? 1 : 0;
  return pattern.map((length, i) => (i % 2 ? length + cap : Math.max(length - cap, cap ? 0.001 : 0)) * Math.max(width, 0.25));
}
