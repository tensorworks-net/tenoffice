// Drag and drop within a document: what is selected goes to where it is let go, or a copy of it does.
import { chain, get, mapPosition, type Op, type TextPosition } from '../../../core/document/op.ts';
import { mapSelection, rangeOf, selectGap, textOf, type TextEdit, type TextSelection } from '../../../core/text/edit/index.ts';
import { blockStarts } from '../../../core/text/text.ts';
import type { WordDocument } from '../../model.ts';
import { selectedCells } from '../cells.ts';
import { deleteSelection, nothing } from '../text.ts';
import { moveStretch } from '../whole.ts';
import { copy } from './copy.ts';
import { paste, pasteWords } from './paste.ts';

export function drop(document: WordDocument, selection: TextSelection, at: TextPosition, copying = false): TextEdit {
  const { path, from, to } = rangeOf(document, selection), depth = path.length, isWithin = path.every((key, i) => key === at.path[i]);
  const offset = at.path.length === depth ? at.offset : (at.path[depth] as number), fragment = copy(document, selection);
  // Cells that are selected cover the whole table for this, as what is in them could go only to where it is already.
  if (!fragment || (isWithin && offset >= from && (at.path.length === depth ? offset <= to : offset < to) && !selectedCells(document, selection)?.several)) return nothing(selection);
  // Whole paragraphs are moved, so what others do to them meanwhile is not lost, and they are not there twice if two people do it.
  const starts = blockStarts(textOf(document, path)), last = to - 1;
  if (!copying && at.path.length === depth && isWithin && !fragment.words && !selectedCells(document, selection) && [from, to, at.offset].every((one) => starts.includes(one))) {
    const { ops, selection: { anchor, focus } } = moveStretch(document, { anchor: { path, offset: from }, focus: { path, offset: last } }, path, from, to, at.offset);
    return { ops, selection: { anchor, focus: { path, offset: focus.offset + 1 } } };
  }
  const place: TextSelection = { anchor: at, focus: at };
  return chain(document, place,
    (document, place) => {
      const { ops } = copying ? nothing(place) : deleteSelection(document, selectGap(document, selection));
      return { ops, selection: mapSelection(place, ops, document) };
    },
    (document, place) => {
      if (fragment.words) return pasteWords(document, place, fragment, 'keepLook');
      const { ops, selection: after } = paste(document, place, fragment, 'keepLook'), start = ops.reduce<TextPosition | undefined>((at, op: Op) => at && mapPosition(at, op, -1), place.focus);
      return { ops, selection: start && get(document, start.path) !== undefined ? { anchor: start, focus: after.focus } : after };
    });
}
