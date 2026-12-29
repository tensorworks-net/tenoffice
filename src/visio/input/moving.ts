// Where keys take the caret in the text of a shape: up and down go by lines, Home and End to the ends of a line.
import type { TextPosition } from '../../core/document/op.ts';
import { isCaret, move, paragraphEnd, rangeOf, textOf, type TextSelection } from '../../core/text/edit/index.ts';
import type { Press } from '../../core/text/edit/input/index.ts';
import { caretAt, lineEdges, moveLine, type VisioEnvironment } from '../layout/index.ts';
import type { VisioDocument } from '../model.ts';

type Placed = TextPosition & { readonly side?: -1 | 1 };
export interface Moved {
  readonly selection: TextSelection;
  readonly x?: number;                     // to be given back if the next key leads up or down too: the caret keeps to it over short lines
}

export function moveTo(drawing: VisioDocument, environment: VisioEnvironment, selection: TextSelection, { to, reach, extend }: Extract<Press, { readonly does: 'move' }>, x?: number): Moved | undefined {
  const focus = selection.focus as Placed, { path } = focus, text = textOf(drawing, path), edges = lineEdges(drawing, focus, environment);
  const go = (place: { readonly offset: number; readonly side?: -1 | 1; readonly x?: number } | undefined): Moved => {
    if (!place) return { selection };
    const there: Placed = { path, offset: place.offset, ...(place.side === -1 && { side: -1 }) };
    return { selection: { anchor: extend ? selection.anchor : there, focus: there }, ...(place.x !== undefined && { x: place.x }) };
  };
  const end = (last: boolean) => ({ offset: last ? paragraphEnd(text, text.blocks.length - 1) : 0 }), start = edges && { offset: edges.start };
  switch (to) {
    case 'left': case 'right': {
      const isAhead = (to === 'right') !== (caretAt(drawing, focus, environment)?.rtl ?? false); // the keys show where, not whether that is forwards
      if (reach === 'end') return go(isAhead ? edges?.end : start);
      const next = move(drawing, selection, reach ? 'word' : 'letter', isAhead ? 1 : -1, extend);
      return { selection: extend ? { anchor: selection.anchor, focus: next.focus } : next };
    }
    case 'home': case 'end': return go(reach ? end(to === 'end') : to === 'end' ? edges?.end : start);
    case 'up': case 'down': {
      const direction = to === 'down' ? 1 : -1;
      if (reach === 'end') return go(end(direction > 0));
      if (reach) return { selection: move(drawing, selection, 'paragraph', direction, extend) };
      let from = focus;
      if (!extend && !isCaret(selection)) { const range = rangeOf(drawing, selection); from = { path, offset: direction < 0 ? range.from : range.to }; }
      return go(moveLine(drawing, from, direction, environment, x) ?? (direction > 0 ? edges?.end : start));
    }
    default: return undefined;
  }
}
