// Moving through text in its own order, by what a reader counts: letters, words, paragraphs. Markers are passed over.
// Going up and down, and left and right where scripts are mixed, is a matter of layout: core/text/layout.ts.
import { nextLetter, nextWord, previousLetter, previousWord, wordAt } from '../layout/words.ts';
import { blockStarts, isParagraph, locate, textLength, type RichText } from '../text.ts';
import { lettersOf, MARKER } from './letters.ts';
import { isMarker } from './markers.ts';
import { blockAt, caret, isCaret, paragraphEnd, rangeOf, select, settle, textOf, type TextRange, type TextSelection } from './selection.ts';

export type Unit = 'letter' | 'word' | 'paragraph' | 'text';
export type Direction = -1 | 1;

// The stretch from an offset to the next of these: what Backspace and Delete take, and arrows go over. A paragraph's end
// counts as a letter and a word, and so does an object between paragraphs. Undefined at the end of the text.
export function stepFrom(text: RichText, offset: number, unit: Unit, direction: Direction): Pick<TextRange, 'from' | 'to'> | undefined {
  if (unit === 'text') return direction < 0 ? { from: 0, to: offset } : { from: offset, to: settle(text, textLength(text)) ?? offset };
  const starts = blockStarts(text);
  let { index, offset: at } = locate(text, offset);
  for (;;) {
    const block = text.blocks[index];
    if (!block) return undefined;
    if (isParagraph(block)) {
      const letters = lettersOf(block), start = starts[index]!;
      const step = direction < 0 ? back(letters, at, unit) : ahead(letters, at, unit);
      if (step) return { from: start + step[0], to: start + step[1] };
      if (direction > 0 && !block.open) return index === text.blocks.length - 1 || onlyMarkersFrom(text, index + 1) ? undefined : { from: starts[index + 1]! - 1, to: starts[index + 1]! };
    } else if (!isMarker(block) && (direction > 0 ? at === 0 : at === 1)) return { from: starts[index]!, to: starts[index]! + 1 };
    index += direction;
    const next = text.blocks[index];
    if (!next) return undefined;
    if (direction > 0) at = 0;
    else {
      // The end of the paragraph before is a step of its own.
      if (isParagraph(next) && !next.open) return { from: starts[index + 1]! - 1, to: starts[index + 1]! };
      at = isParagraph(next) ? lettersOf(next).length : 1;
    }
  }
}

type Step = readonly [from: number, to: number] | undefined;

function ahead(letters: string, from: number, unit: Unit): Step {
  while (letters[from] === MARKER) from++;
  if (from >= letters.length) return undefined;
  return [from, unit === 'letter' ? nextLetter(letters, from) : unit === 'word' ? nextWord(letters, from) : letters.length];
}

function back(letters: string, to: number, unit: Unit): Step {
  to = Math.min(to, letters.length);
  while (letters[to - 1] === MARKER) to--;
  let from = unit === 'letter' ? previousLetter(letters, to) : unit === 'word' ? previousWord(letters, to) : 0;
  while (letters[from] === MARKER) from++;
  return from < to ? [from, to] : undefined;
}
const onlyMarkersFrom = (text: RichText, index: number): boolean => text.blocks.slice(index).every((block) => !isParagraph(block) && isMarker(block));

// Where a caret goes from an offset. Past an object between paragraphs it goes on to the next place it can stand.
export function moveOffset(text: RichText, offset: number, unit: Unit, direction: Direction): number {
  const step = stepFrom(text, offset, unit, direction);
  if (!step) return offset;
  const to = direction < 0 ? step.from : step.to;
  if (settle(text, to) === to) return to;
  const { index } = locate(text, to);
  const beyond = direction < 0 ? text.blocks.findLastIndex((block, i) => i < index && isParagraph(block)) : text.blocks.findIndex((block, i) => i >= index && isParagraph(block));
  if (beyond < 0) return offset;
  return direction < 0 ? paragraphEnd(text, beyond) : blockStarts(text)[beyond]!;
}

// The caret one step on, or with `extend` the selection as far as there. A selection is left at its end by going on from it.
export function move(document: unknown, selection: TextSelection, unit: Unit, direction: Direction, extend = false): TextSelection {
  const { anchor, focus } = selection;
  if (!extend && unit === 'letter' && !isCaret(selection)) {
    const { path, from, to } = rangeOf(document, selection);
    return caret(path, direction < 0 ? from : to);
  }
  const offset = moveOffset(textOf(document, focus.path), focus.offset, unit, direction);
  const there = { path: focus.path, offset };
  return { anchor: extend ? anchor : there, focus: there };
}

// ---- selecting ----

// The word at the caret, as a double click selects it.
export function selectWord(document: unknown, { focus: { path, offset } }: TextSelection, spaces = false): TextSelection {
  const text = textOf(document, path), { index, offset: at } = blockAt(text, offset), block = text.blocks[index];
  if (!isParagraph(block)) return caret(path, offset);
  const start = blockStarts(text)[index]!, letters = lettersOf(block);
  let [from, to] = wordAt(letters, Math.min(at, letters.length), spaces);
  while (from < to && letters[from] === MARKER) from++;
  while (to > from && letters[to - 1] === MARKER) to--;
  return select(path, start + from, start + to);
}

// All of the paragraphs that the selection touches, with the mark of the last one if there is another after it.
export function selectParagraphs(document: unknown, selection: TextSelection): TextSelection {
  const { path, from, to } = rangeOf(document, selection), text = textOf(document, path), starts = blockStarts(text);
  const last = from === to ? blockAt(text, from).index : locate(text, to - 1).index;
  return select(path, starts[(from === to ? blockAt : locate)(text, from).index]!, isParagraph(text.blocks[last]) && last === text.blocks.length - 1 ? paragraphEnd(text, last) : starts[last + 1]!);
}

export function selectAll(document: unknown, { focus: { path } }: TextSelection): TextSelection {
  const text = textOf(document, path);
  return select(path, 0, settle(text, textLength(text)) ?? 0);
}
