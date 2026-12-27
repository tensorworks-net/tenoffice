// What cells are filled with: patterns of 8 by 8 pixels, and gradients that run through the cell or out from its middle.
import { type ColorContext, resolveColor } from '../../core/color.ts';
import { linearEnds } from '../../core/drawing/paint/fill.ts';
import { patternOf, patternPaint } from '../../core/drawing/paint/patterns.ts';
import { entryOf } from '../../core/entries.ts';
import { type Paint, type Rect, solid } from '../../core/paint/scene.ts';
import type { CellFill } from '../model.ts';
import { DOT } from './sizes.ts';

// Excel's patterns by the names that DrawingML has for them.
const PATTERNS: Readonly<Record<string, string>> = {
  gray0625: 'pct10', gray125: 'pct20', lightGray: 'pct25', mediumGray: 'pct50', darkGray: 'pct70',
  darkHorizontal: 'dkHorz', darkVertical: 'dkVert', darkDown: 'dkDnDiag', darkUp: 'dkUpDiag', darkGrid: 'smCheck', darkTrellis: 'trellis',
  lightHorizontal: 'ltHorz', lightVertical: 'ltVert', lightDown: 'ltDnDiag', lightUp: 'ltUpDiag', lightGrid: 'smGrid', lightTrellis: 'diagCross',
};

// The eight rows of foreground dots in Excel 2021 PDFs, at 50% and 100%, also
// checked after saving as Excel 5. The gray patterns are lighter than on screen.
const PRINTED: Readonly<Record<string, string>> = {
  gray0625: '8000000008000000', gray125: '8000080080000800', lightGray: '8800220088002200', mediumGray: '8822882288228822', darkGray: 'aa55aa55aa55aa55',
  darkHorizontal: 'ffffffff00000000', darkVertical: 'f0f0f0f0f0f0f0f0', darkDown: 'f0783c1e0f87c3e1', darkUp: '3c78f0e1c3870f1e',
  darkGrid: 'f0f0f0f00f0f0f0f', darkTrellis: 'ff7e3c7effe7c3e7',
  lightHorizontal: 'ffff000000000000', lightVertical: 'c0c0c0c0c0c0c0c0', lightDown: 'c06030180c060381', lightUp: '183060c08103060c',
  lightGrid: 'ffffc0c0c0c0c0c0', lightTrellis: 'd87070d88d07078d',
};

// A paint that is the same for every cell, one for the cell's box, or nothing.
export type FillPaint = Paint | ((box: Rect) => Paint) | undefined;

export function fillPaintOf(fill: CellFill | undefined, colors: ColorContext, printer?: number): FillPaint {
  if (!fill) return undefined;
  if (fill.type === 'pattern') {
    if (fill.pattern === 'none') return undefined;
    const back = { ...colors, auto: [255, 255, 255, 1] as const };
    if (fill.pattern === 'solid') return solid(resolveColor(fill.color ?? { indexed: 64 }, colors));
    const front = resolveColor(fill.color ?? { indexed: 64 }, colors), behind = resolveColor(fill.background ?? { indexed: 65 }, back);
    if (printer) {
      const bits = entryOf(PRINTED, fill.pattern);
      if (bits) return patternOf(bits, front, behind, DOT / printer);
    }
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
