// Capitals and small letters, over a selection or the word at the caret.
import { blockStarts, type Paragraph, type RichText } from '../text.ts';
import type { TextContext } from './context.ts';
import { lettersOf } from './letters.ts';
import { selectWord } from './move.ts';
import { edited, insertion, piecesIn, type Splice } from './pieces.ts';
import { isCaret, mapSelection, textOf, type TextEdit, type TextRange, type TextSelection } from './selection.ts';

export type LetterCase = 'upper' | 'lower' | 'title' | 'sentence' | 'toggle';

const upper = (char: string, language?: string): string => char.toLocaleUpperCase(language);
const lower = (char: string, language?: string): string => char.toLocaleLowerCase(language);

// A letter as it is to be. It may become more than one: ß is SS. `begins`: whether it is the first of a word or a sentence.
type Convert = (char: string, begins: (what: 'words' | 'sentences') => boolean, language?: string) => string;
const CASES: Readonly<Record<LetterCase, Convert>> = {
  upper: (char, _, language) => upper(char, language),
  lower: (char, _, language) => lower(char, language),
  title: (char, begins, language) => (begins('words') ? upper : lower)(char, language),
  sentence: (char, begins, language) => (begins('sentences') ? upper : lower)(char, language),
  toggle: (char, _, language) => (char === lower(char, language) ? upper : lower)(char, language),
};

// As little of the text as possible is written anew, for what stays keeps its place for others: only a space goes with the words
// around it. In as much text as this, where that would be a hundred thousand places, all that is between them does.
const LONG = 50_000;

export function changeCase<D>(document: D, selection: TextSelection, context: TextContext<D>, to: LetterCase): TextEdit {
  const ranges = context.ranges(document, isCaret(selection) ? selectWord(document, selection) : selection), length = ranges.reduce((sum, range) => sum + range.to - range.from, 0);
  const ops = ranges.flatMap((range) => edited(range.path, [...changesIn(textOf(document, range.path), range, CASES[to], length > LONG ? Infinity : 1)]));
  return { ops, selection: mapSelection(selection, ops) };
}

function* changesIn(text: RichText, { from, to }: TextRange, convert: Convert, reach: number): Generator<Splice> {
  for (const { text: letters, offset, index, paragraph, props } of piecesIn(text, from, to)) {
    if (!letters) continue;
    const start = offset - blockStarts(text)[index]!, language = known(props.language);
    let first = 0, last = 0, insert = '', at = 0; // those that change so far, from the first to behind the last
    const begins: Parameters<Convert>[1] = (what) => beginnings(paragraph!)[what].has(start + at);
    const done = (): Splice[] => (insert ? [{ at: offset + first, delete: last - first }, { at: offset + first, insert: [insertion(insert, props)] }] : []);
    // A long selection gets a single replacement per run. In ASCII each input letter stays one code unit,
    // even for Turkish I, so we can convert the run at once and keep both unchanged ends in place.
    if (reach === Infinity && (convert === CASES.upper || convert === CASES.lower) && !/[^\x00-\x7f]/.test(letters)) {
      const changed = (convert === CASES.upper ? upper : lower)(letters, language);
      if (changed === letters) continue;
      while (letters.charCodeAt(first) === changed.charCodeAt(first)) first++;
      last = letters.length;
      while (letters.charCodeAt(last - 1) === changed.charCodeAt(last - 1)) last--;
      insert = changed.slice(first, last);
      yield* done();
      continue;
    }
    for (const char of letters) {
      const now = convert(char, begins, language);
      if (now !== char) {
        if (insert && at - last <= reach) insert += letters.slice(last, at) + now;
        else {
          yield* done();
          [first, insert] = [at, now];
        }
        last = at + char.length;
      }
      at += char.length;
    }
    yield* done();
  }
}

// Where the first letters of words and of sentences are in a paragraph.
const SENTENCE = /(?:^[^\p{L}\p{N}]*|[.!?…]["'”’)\]]*\s+(?!\s)[^\p{L}\p{N}]{0,99})\p{L}|[。！？]\s*\p{L}/gu;
let segmenter: Intl.Segmenter | undefined;
const found = new WeakMap<Paragraph, Record<'words' | 'sentences', ReadonlySet<number>>>();

function beginnings(paragraph: Paragraph): Record<'words' | 'sentences', ReadonlySet<number>> {
  let result = found.get(paragraph);
  if (!result) {
    segmenter ??= new Intl.Segmenter(undefined, { granularity: 'word' });
    const letters = lettersOf(paragraph), words = new Set<number>(), sentences = new Set<number>();
    for (const { index, segment, isWordLike } of segmenter.segment(letters)) if (isWordLike) words.add(index + Math.max(0, segment.search(/\p{L}/u)));
    for (const { index, 0: { length } } of letters.matchAll(SENTENCE)) sentences.add(index + length - (/[\udc00-\udfff]/.test(letters[index + length - 1]!) ? 2 : 1));
    found.set(paragraph, (result = { words, sentences }));
  }
  return result;
}

// Files name languages in all kinds of ways, and an unknown one is an error to JavaScript.
const languages = new Map<string, string | undefined>();
function known(language: string | undefined): string | undefined {
  if (!language) return undefined;
  if (!languages.has(language)) {
    let valid: string | undefined;
    try { [valid] = Intl.getCanonicalLocales(language); } catch { /* not a language */ }
    languages.set(language, valid);
  }
  return languages.get(language);
}
