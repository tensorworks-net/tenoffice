// A paragraph as a string with one character for each offset, for looking at its letters and words across its runs.
import { inlineLength, isParagraph, type Paragraph, type RichText } from '../text.ts';
import { isMarker } from './markers.ts';

export const OBJECT = '\ufffc';
export const MARKER = '\u2060'; // a word joiner: nothing to see, and no end of a word

const known = new WeakMap<Paragraph, string>();

export function lettersOf(paragraph: Paragraph): string {
  let letters = known.get(paragraph);
  if (letters === undefined) {
    letters = paragraph.content.map(({ text, embed }) => text ?? (isMarker(embed!) ? MARKER : OBJECT)).join('');
    known.set(paragraph, letters);
  }
  return letters;
}

export const BLOCK = '\ufdd0'; // an object between paragraphs: a character that no text has

// The same of a whole text, marks and objects between paragraphs included. No word goes on beyond one of these, also where
// somebody else has taken the mark before it.
export const allLetters = ({ blocks }: RichText): string => blocks.map((block, i) => {
  if (isParagraph(block)) return lettersOf(block) + (block.open ? '' : '\n');
  const before = blocks[i - 1];
  return isMarker(block) && !(isParagraph(before) && before.open) ? MARKER : BLOCK;
}).join('');

// Whether there is anything to see in a paragraph before an offset in it.
export function anythingBefore(paragraph: Paragraph, offset: number): boolean {
  let at = 0;
  for (const inline of paragraph.content) {
    if (at >= offset) return false;
    if (inline.text !== undefined || !isMarker(inline.embed!)) return true;
    at += inlineLength(inline);
  }
  return false;
}
