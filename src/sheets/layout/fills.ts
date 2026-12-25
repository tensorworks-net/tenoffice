// What cells are filled with: patterns of 8 by 8 pixels, and gradients that run through the cell or out from its middle.
import { type ColorContext, resolveColor } from '../../core/color.ts';
import { linearEnds } from '../../core/drawing/paint/fill.ts';
import { patternPaint } from '../../core/drawing/paint/patterns.ts';
import { entryOf } from '../../core/entries.ts';
import { type Paint, type Rect, solid } from '../../core/paint/scene.ts';
import type { CellFill } from '../model.ts';

// Excel's patterns by the names that DrawingML has for them.
const PATTERNS: Readonly<Record<string, string>> = {
  gray0625: 'pct10', gray125: 'pct20', lightGray: 'pct25', mediumGray: 'pct50', darkGray: 'pct70',
  darkHorizontal: 'dkHorz', darkVertical: 'dkVert', darkDown: 'dkDnDiag', darkUp: 'dkUpDiag', darkGrid: 'smCheck', darkTrellis: 'trellis',
  lightHorizontal: 'ltHorz', lightVertical: 'ltVert', lightDown: 'ltDnDiag', lightUp: 'ltUpDiag', lightGrid: 'smGrid', lightTrellis: 'diagCross',
};

// A paint that is the same for every cell, one for the cell's box, or nothing.
export type FillPaint = Paint | ((box: Rect) => Paint) | undefined;

export function fillPaintOf(fill: CellFill | undefined, colors: ColorContext): FillPaint {
  if (!fill) return undefined;
  if (fill.type === 'pattern') {
    if (fill.pattern === 'none') return undefined;
    const back = { ...colors, auto: [255, 255, 255, 1] as const };
    if (fill.pattern === 'solid') return solid(resolveColor(fill.color ?? { indexed: 64 }, colors));
    const front = resolveColor(fill.color ?? { indexed: 64 }, colors), behind = resolveColor(fill.background ?? { indexed: 65 }, back);
    return patternPaint(entryOf(PATTERNS, fill.pattern) ?? 'pct50', front, behind);
  }
  const stops = fill.stops.map(({ at, color }) => ({ at, color: resolveColor(color, colors) })).sort((a, b) => a.at - b.at);
  if (stops.length < 2) return stops[0] && solid(stops[0].color);
  const { box: inner, angle = 0 } = fill;
  if (!inner) return (box) => ({ type: 'linear', ...linearEnds(box, angle, true), stops });
  return (box) => {
    const left = Math.min(inner.left, inner.right), top = Math.min(inner.top, inner.bottom);
    const focus = {
      x: box.x + left * box.width, y: box.y + top * box.height,
      width: Math.abs(inner.right - inner.left) * box.width, height: Math.abs(inner.bottom - inner.top) * box.height,
    };
    return { type: 'box', bounds: box, focus, stops };
  };
}
