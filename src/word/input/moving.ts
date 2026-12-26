// Where keys and the pointer take the caret in a document that has been laid out: up and down go by lines, Home and End to the
// ends of one, a click to the nearest letter.
import { samePath, type Path, type TextPosition } from '../../core/document/op.ts';
import { transformPoint } from '../../core/paint/scene.ts';
import type { PagePoint } from '../../core/paint/stack.ts';
import { selectTo, type Press } from '../../core/text/edit/input/index.ts';
import { isCaret, paragraphEnd, rangeOf, textOf, type TextRange, type TextSelection } from '../../core/text/edit/index.ts';
import { isParagraph, locate } from '../../core/text/text.ts';
import { rangesOf } from '../edit/cells.ts';
import { endsOf, move } from '../edit/move.ts';
import { caret, lineEdges, moveLine, movePage, positionAt, selectionRects, type PlacedRects } from '../layout/positions.ts';
import type { DrawingArea } from '../layout/areas.ts';
import { drawingsOn } from '../layout/hits.ts';
import type { WordLayout } from '../layout/layout.ts';
import type { LaidPage } from '../layout/types.ts';
import type { WordDocument } from '../model.ts';
import { isDrawn, textAt, type WordSelection } from './selection.ts';

// A selection of which it is known at the end of which line its caret is, where a line ends and another begins.
type Placed = TextPosition & { readonly side?: -1 | 1 };
export const sideOf = (selection: WordSelection): -1 | 1 => (isDrawn(selection) ? 1 : (selection.focus as Placed).side ?? 1);

export interface Moved {
  readonly selection: TextSelection;
  readonly x?: number;                     // to be given back if the next key leads up or down too: the caret keeps to it over short lines
}

export function moveTo(layout: WordLayout, selection: TextSelection, { to, reach, extend }: Extract<Press, { readonly does: 'move' }>, x?: number): Moved {
  const { document } = layout, { focus } = selection, side = sideOf(selection);
  const go = (place: (Placed & { readonly x?: number }) | undefined): Moved => {
    if (!place) return { selection };
    const there: Placed = { path: place.path, offset: place.offset, ...(place.side === -1 && { side: -1 }) };
    return { selection: { anchor: extend ? selection.anchor : there, focus: there }, ...(place.x !== undefined && { x: place.x }) };
  };
  const edge = (end: boolean, at: TextPosition = focus): TextPosition | undefined => lineEdges(layout, at, side)?.[end ? 'end' : 'start'];
  switch (to) {
    case 'left': case 'right': {
      // The keys show where, not whether that is forwards.
      const isAhead = (to === 'right') !== (caret(layout, focus, side)?.rtl ?? false);
      return reach === 'end' ? go(edge(isAhead)) : { selection: move(document, selection, reach ? 'word' : 'letter', isAhead ? 1 : -1, extend) };
    }
    case 'home': case 'end': return go(reach ? endsOf(document, focus.path)[to === 'end' ? 1 : 0] : edge(to === 'end'));
    case 'up': case 'down': {
      const direction = to === 'down' ? 1 : -1;
      if (reach === 'end') return go(endsOf(document, focus.path)[direction > 0 ? 1 : 0]);
      if (reach) return { selection: move(document, selection, 'paragraph', direction, extend) };
      const from = extend || isCaret(selection) ? focus : endOf(rangeOf(document, selection), direction);
      return go(moveLine(layout, from, direction, side, x) ?? edge(direction > 0, from)); // on the last line to its end
    }
    case 'pageUp': case 'pageDown': return go(movePage(layout, focus, to === 'pageDown' ? 1 : -1, side, x) ?? endsOf(document, focus.path)[to === 'pageDown' ? 1 : 0]);
  }
}
const endOf = ({ path, from, to }: TextRange, direction: -1 | 1): TextPosition => ({ path, offset: direction < 0 ? from : to });

// What a click selects, a second one the word there and a third the paragraph. `from`: what was selected where the button was
// pressed, if it has been dragged to here since, or what is selected if Shift is held.
export function pointTo(layout: WordLayout, { page, x, y }: PagePoint, clicks = 1, from?: TextSelection): TextSelection | undefined {
  const place = positionAt(layout, page, x, y);
  if (!place) return undefined;
  const { path, offset, side } = place, there: Placed = { path, offset, ...(side === -1 && { side }) };
  const selection = selectTo(layout.document, there, clicks, from);
  return from && clicks === 1 ? withEnd(layout.document, selection) : selection;
}

// Whoever drags over all letters of a paragraph means its end too, and with it how it looks.
function withEnd(document: WordDocument, selection: TextSelection): TextSelection {
  if (isCaret(selection) || !samePath(selection.anchor.path, selection.focus.path)) return selection;
  const { path, from, to } = rangeOf(document, selection), text = textOf(document, path), { index, offset } = locate(text, to), block = text.blocks[index];
  if (!isParagraph(block) || !offset || block.open || to - offset < from || to !== paragraphEnd(text, index) || !isParagraph(text.blocks[index + 1])) return selection;
  const end = { path, offset: to + 1 };
  return selection.anchor.offset === to ? { anchor: end, focus: selection.focus } : { anchor: selection.anchor, focus: end };
}

// Everything that is selected, page by page, or only what is on some of the pages. Nothing for a caret and for drawings, which have `marks`.
export const selectedRects = (layout: WordLayout, selection: WordSelection, pages?: readonly LaidPage[]): PlacedRects[] => (isDrawn(selection) || isCaret(selection) ? []
  : rangesOf(layout.document, selection).flatMap(({ path, from, to }) => selectionRects(layout, path, from, to, pages)));

// Where one is that is in no group: on a page, or else on that where the text is that holds it.
export function areaOf(layout: WordLayout, path: Path, page?: number): (DrawingArea & { readonly page: number }) | undefined {
  const holder = caret(layout, { path: path.slice(0, -2), offset: path.at(-2) as number })?.page;
  for (const on of new Set([page, holder])) {
    const area = on === undefined ? undefined : [...drawingsOn(layout, on)].find((one) => samePath(one.path, path));
    if (area) return { ...area, page: on! };
  }
  return undefined;
}

// Where the caret is, or the first of the drawings, for `input.place`. With `pages` only if it is on one of them, as for the carets of
// others: to look for each, all pages up to it would be laid out.
export function placeOf(layout: WordLayout, selection: WordSelection, pages?: readonly LaidPage[]): ReturnType<typeof caret> {
  const at = caret(layout, textAt(selection).focus, sideOf(selection), undefined, pages), path = isDrawn(selection) ? selection.drawings[0]?.path : undefined;
  const area = path && areaOf(layout, path.slice(0, path.lastIndexOf('drawing') + 1));
  if (!at || !area) return at;
  const { matrix, frame: { width, height }, page } = area, [x, y] = transformPoint(matrix, 0, 0), [, bottom] = transformPoint(matrix, width, height);
  return { ...at, page, x, y: Math.min(y, bottom), height: Math.max(1, Math.abs(bottom - y)) };
}
