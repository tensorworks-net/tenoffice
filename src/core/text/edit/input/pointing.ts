// What clicks select in a text, once the layout has said which place they are at: the first one a place, the second the word
// there, the third the paragraph.
import type { TextPosition } from '../../../document/op.ts';
import { selectParagraphs, selectWord } from '../move.ts';
import type { TextSelection } from '../selection.ts';

// `from`: what was selected where the button was pressed, if it has been dragged to here since, or what is selected if Shift is held.
export function selectTo(document: unknown, there: TextPosition, clicks = 1, from?: TextSelection): TextSelection {
  if (clicks === 1) return { anchor: from?.anchor ?? there, focus: there };
  const here = { anchor: there, focus: there }, { anchor, focus } = clicks === 2 ? selectWord(document, here, true) : selectParagraphs(document, here);
  if (!from) return { anchor, focus };
  // By words and paragraphs a selection grows to either side, and what it began with stays in it.
  const [first, last] = isBefore(from.anchor, from.focus) ? [from.anchor, from.focus] : [from.focus, from.anchor];
  return isBefore(anchor, first) ? { anchor: last, focus: anchor } : { anchor: first, focus };
}

// Whether a place comes before another, or is the same. What is in an object comes after the place where that stands.
export function isBefore(a: TextPosition, b: TextPosition): boolean {
  const first = [...a.path, a.offset], second = [...b.path, b.offset], at = first.findIndex((key, i) => key !== second[i]);
  return at < 0 || first[at]! < second[at]!;
}
