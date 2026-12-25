// Steps through text for moving a caret and selecting words, in the order of the text. Offsets are the text's own.

let segmenter: Intl.Segmenter | undefined;
const letters = (text: string): Intl.Segments =>
  (segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' })).segment(text);
let words: Intl.Segmenter | undefined;

// A letter is what a reader takes for one: with its accents, a flag, a family of emoji.
export function nextLetter(text: string, offset: number): number {
  if (offset >= text.length) return text.length;
  if (text.charCodeAt(offset) < 0x300 && !(text.charCodeAt(offset + 1) >= 0x300)) return offset + 1;
  const { index, segment } = letters(text.slice(offset, offset + 64)).containing(0)!;
  return offset + index + segment.length;
}

export function previousLetter(text: string, offset: number): number {
  if (offset <= 1) return 0;
  if (text.charCodeAt(offset - 1) < 0x300) return offset - 1;
  const from = Math.max(0, offset - 64);
  return from + letters(text.slice(from, offset)).containing(offset - from - 1)!.index;
}

// Word's idea of a word for these: letters and digits, or a row of punctuation; the spaces after it belong to it.
const isSpace = (char: string | undefined): boolean => char !== undefined && /[\s\u00a0]/.test(char);

interface Segment { readonly start: number; readonly end: number }

function* segments(text: string): Generator<Segment> {
  words ??= new Intl.Segmenter(undefined, { granularity: 'word' });
  let start = 0, mark = false, end = 0;
  for (const { index, segment, isWordLike } of words.segment(text)) {
    const joins = end === index && index > 0 && !isWordLike && mark && !isSpace(segment[0]); // punctuation in a row is one
    if (!joins) {
      if (end > start) yield { start, end };
      start = index;
    }
    mark = !isWordLike && !isSpace(segment[0]);
    end = index + segment.length;
  }
  if (end > start) yield { start, end };
}

// The start of the next word, over the spaces before it.
export function nextWord(text: string, offset: number): number {
  for (const { start } of segments(text)) if (start > offset && !isSpace(text[start])) return start;
  return text.length;
}

export function previousWord(text: string, offset: number): number {
  let found = 0;
  for (const { start } of segments(text)) {
    if (start >= offset) break;
    if (!isSpace(text[start])) found = start;
  }
  return found;
}

// The word a double click selects, with the spaces after it if `spaces`.
export function wordAt(text: string, offset: number, spaces = false): readonly [start: number, end: number] {
  let found: Segment = { start: 0, end: 0 };
  for (const segment of segments(text)) {
    if (segment.start > offset || (segment.start === offset && offset === text.length)) break;
    found = segment;
  }
  let { end } = found;
  if (spaces) while (text[end] === ' ') end++;
  return [found.start, end];
}
