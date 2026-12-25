// Where keys and the pointer take the caret in a document that has been laid out: up and down go by lines, Home and End to the
// ends of one, a click to the nearest letter.
import { type TextPosition } from '../../core/document/op.ts';
import type { PagePoint } from '../../core/paint/stack.ts';
import type { Press } from '../../core/text/edit/input/index.ts';
import { isCaret, rangeOf, selectParagraphs, selectWord, type TextRange, type TextSelection } from '../../core/text/edit/index.ts';
import { rangesOf } from '../edit/cells.ts';
import { endsOf, move } from '../edit/move.ts';
import { caret, lineEdges, moveLine, movePage, positionAt, selectionRects, type PlacedRects } from '../layout/positions.ts';
import type { WordLayout } from '../layout/layout.ts';
import type { LaidPage } from '../layout/types.ts';

// A selection of which it is known at the end of which line its caret is, where a line ends and another begins.
type Placed = TextPosition & { readonly side?: -1 | 1 };
export const sideOf = ({ focus }: TextSelection): -1 | 1 => (focus as Placed).side ?? 1;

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
  const { document } = layout, place = positionAt(layout, page, x, y);
  if (!place) return undefined;
  const { path, offset, side } = place, there: Placed = { path, offset, ...(side === -1 && { side }) };
  if (clicks === 1) return { anchor: from?.anchor ?? there, focus: there };
  const here = { anchor: there, focus: there }, { anchor, focus } = clicks === 2 ? selectWord(document, here, true) : selectParagraphs(document, here);
  if (!from) return { anchor, focus };
  // By words and paragraphs a selection grows to either side, and what it began with stays in it.
  const [first, last] = isBefore(from.anchor, from.focus) ? [from.anchor, from.focus] : [from.focus, from.anchor];
  return isBefore(anchor, first) ? { anchor: last, focus: anchor } : { anchor: first, focus };
}

// Whether a place comes before another, or is the same. What is in an object comes after the place where that stands.
function isBefore(a: TextPosition, b: TextPosition): boolean {
  const first = [...a.path, a.offset], second = [...b.path, b.offset], at = first.findIndex((key, i) => key !== second[i]);
  return at < 0 || first[at]! < second[at]!;
}

// Everything that is selected, page by page, or only what is on some of the pages. Nothing for a caret.
export const selectedRects = (layout: WordLayout, selection: TextSelection, pages?: readonly LaidPage[]): PlacedRects[] => (isCaret(selection) ? []
  : rangesOf(layout.document, selection).flatMap(({ path, from, to }) => selectionRects(layout, path, from, to, pages)));
