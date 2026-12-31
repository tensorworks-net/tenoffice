// Where keys and the pointer take the caret on a slide: up and down go by lines, and on from cell to cell, Home and End to the
// ends of a line, a click to the nearest letter. In a diagram the layout knows of the shapes that show its texts, and commands of the
// texts themselves; between the two lead `said` and `laid`.
import type { TextPosition } from '../../core/document/op.ts';
import type { PlacedText } from '../../core/math/in-text.ts';
import { blockOf } from '../../core/drawing/edit/table.ts';
import { IDENTITY, transformPoint, type Matrix, type Rect } from '../../core/paint/scene.ts';
import { equationOf, isCaret, move, paragraphEnd, rangeOf, select, selectAll, textOf, type TextSelection } from '../../core/text/edit/index.ts';
import type { Press } from '../../core/text/edit/input/index.ts';
import { TEXT } from '../edit/context.ts';
import { caretAt, lineEdges, moveLine, placedParagraph, selectionRects, tableEdges, type SlideCaret, type SlideEnvironment } from '../layout/index.ts';
import type { Sheet } from '../resolve/index.ts';
import { areCells, cellBeside, cellsOf, pointBeside } from './selection.ts';

export interface SlideView {
  readonly sheet: Sheet;                   // `sheetAt(presentation, ['slides', 3])`
  readonly environment: SlideEnvironment;
  readonly diagrams?: typeof import('./diagram.ts'); // as soon as there is one
}

// A place of which it is known at the end of which line it is, where a line ends and another begins.
type Placed = TextPosition & { readonly side?: -1 | 1 };
const sided = ({ path, offset }: TextPosition, { side }: Placed): Placed => ({ path, offset, ...(side === -1 && { side }) });
export const laid = ({ sheet, environment, diagrams }: SlideView, at: Placed): Placed => { const shown = diagrams?.toShape(sheet, at, environment); return shown ? sided(shown, at) : at; };
export const said = ({ sheet, environment, diagrams }: SlideView, at: Placed): Placed => { const text = diagrams?.toPoint(sheet, at, environment); return text ? sided(text, at) : sided(at, at); };

export interface Moved {
  readonly selection: TextSelection;
  readonly x?: number;                     // to be given back if the next key leads up or down too: the caret keeps to it over short lines
}

// Undefined: the key means nothing here, as Page Down does, which leads to the next slide.
export function moveTo(view: SlideView, selection: TextSelection, { to, reach, extend }: Extract<Press, { readonly does: 'move' }>, x?: number): Moved | undefined {
  const { sheet, environment } = view, document = sheet.presentation, focus = selection.focus as Placed;
  const go = (place: (Placed & { readonly x?: number }) | undefined): Moved => {
    if (!place) return { selection };
    const there = said(view, place);
    return { selection: { anchor: extend ? selection.anchor : there, focus: there }, ...(place.x !== undefined && { x: place.x }) };
  };
  const text = textOf(document, focus.path), edges = lineEdges(sheet, laid(view, focus), environment);
  const end = (last: boolean): Placed => ({ path: focus.path, offset: last ? paragraphEnd(text, text.blocks.length - 1) : 0 });
  switch (to) {
    case 'left': case 'right': {
      // The keys show where, not whether that is forwards.
      const isAhead = (to === 'right') !== (caretAt(sheet, laid(view, focus), environment)?.rtl ?? false);
      if (reach === 'end') return go(edges?.[isAhead ? 'end' : 'start']);
      const next = move(document, areCells(selection) ? select(focus.path, focus.offset) : selection, reach ? 'word' : 'letter', isAhead ? 1 : -1, extend);
      const isStuck = next.focus.offset === focus.offset && (extend || isCaret(selection)), by = isAhead ? 1 : -1;
      const beside = isStuck ? cellBeside(document, selection, to) : undefined;
      const point = isStuck && !extend ? pointBeside(document, selection, by) : undefined;
      if (point) return go(point);
      if (!beside) return { selection: extend ? { anchor: selection.anchor, focus: next.focus } : next };
      const entersAtStart = (to === 'right') !== (caretAt(sheet, laid(view, beside.focus), environment)?.rtl ?? false);
      return go(entersAtStart ? beside.focus : selectAll(document, beside).focus);
    }
    case 'home': case 'end': return go(reach ? end(to === 'end') : edges?.[to === 'end' ? 'end' : 'start']);
    case 'up': case 'down': {
      const direction = to === 'down' ? 1 : -1;
      if (reach === 'end') return go(end(direction > 0));
      if (reach) return { selection: move(document, selection, 'paragraph', direction, extend) };
      let from = focus;
      if (!extend && !isCaret(selection) && !areCells(selection)) { const range = rangeOf(document, selection); from = { path: range.path, offset: direction < 0 ? range.from : range.to }; }
      return go(moveLine(sheet, laid(view, from), direction, environment, x) ?? (extend ? undefined : pointBeside(document, selection, direction)) ?? edges?.[direction > 0 ? 'end' : 'start']); // on the last line to its end
    }
    default: return undefined;
  }
}

// ---- what to show ----

// The paragraph with an equation in it, as it is laid out, and what of the equation is selected.
export function paragraphOf(view: SlideView, at: TextPosition): PlacedText | undefined {
  const { path, offset } = laid(view, at);
  return placedParagraph(view.sheet, { path, offset }, view.environment);
}
function inEquation(view: SlideView, selection: TextSelection) {
  const at = equationOf(selection), text = at && view.environment.inEquations && paragraphOf(view, at), found = text && view.environment.inEquations!.writtenIn(selection, text);
  return found && { ...found, matrix: text.matrix };
}

export function caretOf(view: SlideView, selection: TextSelection): SlideCaret | undefined {
  const { caret, matrix } = inEquation(view, selection) ?? {};
  if (caret && matrix) return { from: transformPoint(matrix, caret.x, caret.y), to: transformPoint(matrix, caret.x, caret.y + caret.height) };
  return isCaret(selection) ? caretAt(view.sheet, laid(view, selection.focus), view.environment) : undefined;
}

// The selected letters, or cells, as rectangles that the matrix takes to the slide.
export function selectedRects(view: SlideView, selection: TextSelection): { readonly rects: readonly Rect[]; readonly matrix: Matrix }[] {
  const { sheet, environment } = view, document = sheet.presentation;
  if (areCells(selection)) {
    const cells = cellsOf(document, selection), block = cells && blockOf(document, cells), edges = cells && tableEdges(sheet, cells.anchor.path.slice(0, -5), environment);
    if (!block || !edges) return [];
    const [from, to] = [edges.columns[block.left]!, edges.columns[block.right + 1]!], [top, bottom] = [edges.rows[block.top]!, edges.rows[block.bottom + 1]!];
    return [{ rects: [{ x: Math.min(from, to), y: top, width: Math.abs(to - from), height: bottom - top }], matrix: IDENTITY }];
  }
  if (isCaret(selection)) return [];
  const inside = inEquation(view, selection);
  if (inside) return inside.rects.length ? [{ rects: inside.rects, matrix: inside.matrix }] : [];
  return TEXT.ranges(document, selection).flatMap(({ path, from, to }) => {
    const [start, end] = [laid(view, { path, offset: from }), laid(view, { path, offset: to })];
    return selectionRects(sheet, { path: start.path, from: start.offset, to: end.path === start.path || end.path.join() === start.path.join() ? end.offset : start.offset }, environment) ?? [];
  });
}
