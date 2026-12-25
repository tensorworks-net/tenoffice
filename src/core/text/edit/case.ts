// Capitals and small letters, over a selection or the word at the caret.
import { equal } from '../../equal.ts';
import type { CharacterProps } from '../properties.ts';
import { blockStarts, type Paragraph } from '../text.ts';
import type { TextContext } from './context.ts';
import { lettersOf } from './letters.ts';
import { selectWord } from './move.ts';
import { edited, piecesIn, type Splice } from './pieces.ts';
import { isCaret, mapSelection, textOf, type TextEdit, type TextSelection } from './selection.ts';

export type LetterCase = 'upper' | 'lower' | 'title' | 'sentence' | 'toggle';

const upper = (char: string, language?: string): string => char.toLocaleUpperCase(language);
const lower = (char: string, language?: string): string => char.toLocaleLowerCase(language);

// A letter as it is to be. It may become more than one: ß is SS.
const CASES: Readonly<Record<LetterCase, (char: string, begins: { readonly word: boolean; readonly sentence: boolean }, language?: string) => string>> = {
  upper: (char, _, language) => upper(char, language),
  lower: (char, _, language) => lower(char, language),
  title: (char, { word }, language) => (word ? upper : lower)(char, language),
  sentence: (char, { sentence }, language) => (sentence ? upper : lower)(char, language),
  toggle: (char, _, language) => (char === lower(char, language) ? upper : lower)(char, language),
};

export function changeCase<D>(document: D, selection: TextSelection, context: TextContext<D>, to: LetterCase): TextEdit {
  const convert = CASES[to];
  const ops = context.ranges(document, isCaret(selection) ? selectWord(document, selection) : selection).flatMap(({ path, from, to: end }) => {
    const text = textOf(document, path), splices: Splice[] = [];
    // Letters next to each other that change go together.
    let changed: { at: number; length: number; insert: string; props: CharacterProps } | undefined;
    const flush = (): void => {
      if (changed) splices.push({ at: changed.at, delete: changed.length }, { at: changed.at, insert: [{ insert: changed.insert, props: changed.props }] });
      changed = undefined;
    };
    for (const { text: letters, offset, index, paragraph, props } of piecesIn(text, from, end)) {
      if (!letters) continue;
      const start = blockStarts(text)[index]!, { words, sentences } = beginnings(paragraph!), language = known(props.language);
      let at = offset;
      for (const char of letters) {
        const insert = convert(char, { word: words.has(at - start), sentence: sentences.has(at - start) }, language);
        if (insert !== char) {
          if (!changed || changed.at + changed.length !== at || !equal(changed.props, props)) (flush(), changed = { at, length: 0, insert: '', props });
          changed!.insert += insert;
          changed!.length += char.length;
        }
        at += char.length;
      }
    }
    flush();
    return edited(path, splices);
  });
  return { ops, selection: mapSelection(selection, ops) };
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
