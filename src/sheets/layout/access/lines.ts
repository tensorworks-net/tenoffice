// The rows and columns that a window shows of a sheet, from all of its panes, with where they are in the window.
import type { Line } from '../axis.ts';
import type { SheetGeometry } from '../geometry.ts';
import { leftOf } from '../geometry.ts';
import type { Pane, SheetWindow } from '../panes.ts';

export interface SeenLine {
  readonly index: number;
  readonly at: number;                     // where it begins, in points of the sheet from the corner of the window,
  readonly size: number;
  readonly from: number;                   // and what is to be seen of it
  readonly to: number;
  readonly pane: Pane;                     // one of those it is in
}

// A window that is split may show the same row twice: the one in the part that is `main` counts.
function seenIn({ panes, zoom }: SheetWindow, linesOf: (pane: Pane) => readonly Line[], startOf: (line: Line) => number, side: 'x' | 'y'): SeenLine[] {
  const found = new Map<number, SeenLine>();
  for (const pane of panes.toReversed()) {
    const { rect, scroll } = pane, low = rect[side] / zoom, high = low + rect[side === 'x' ? 'width' : 'height'] / zoom;
    for (const line of linesOf(pane)) {
      const at = low + startOf(line) - scroll[side], from = Math.max(low, at), to = Math.min(high, at + line.size);
      if (to > from && !found.has(line.index)) found.set(line.index, { index: line.index, at, size: line.size, from, to, pane });
    }
  }
  return [...found.values()].sort((a, b) => a.index - b.index);
}

export const rowsIn = (window: SheetWindow): SeenLine[] =>
  seenIn(window, ({ cells }) => window.geometry.rows.lines(cells.top, cells.bottom), ({ start }) => start, 'y');
export const columnsIn = (window: SheetWindow): SeenLine[] =>
  seenIn(window, ({ cells }) => window.geometry.columns.lines(cells.left, cells.right), ({ index }) => leftOf(window.geometry, index), 'x');

// What several of them take up together, a merged cell: where all of it is, and what can be seen.
export interface Extent { readonly at: number; readonly size: number; readonly from: number; readonly to: number }
export function extentOf(lines: readonly SeenLine[], first: number, last: number, { rows, columns, rtl }: SheetGeometry, side: 'x' | 'y'): Extent {
  const own = lines.filter(({ index }) => index >= first && index <= last), one = own[0]!, axis = side === 'x' ? columns : rows, size = axis.end(last) - axis.start(first);
  const at = side === 'x' && rtl ? one.at + one.size + (axis.start(one.index) - axis.start(first)) - size : one.at - (axis.start(one.index) - axis.start(first));
  return { at, size, from: Math.min(...own.map(({ from }) => from)), to: Math.max(...own.map(({ to }) => to)) };
}
