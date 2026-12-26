// The spaces between words that are taken out, moved or put in: whoever takes "two" out of "one two three" means "one three",
// and whoever puts "two" behind "one" means "one two". Only for whole words; part of one is taken as it is.
import { chain } from '../../document/op.ts';
import { isParagraph, locate, type RichText } from '../text.ts';
import { lettersOf, MARKER, OBJECT } from './letters.ts';
import { edited, insertion, newText, type Insertion } from './pieces.ts';
import { blockAt, isCaret, paragraphEnd, rangeOf, select, textOf, type TextEdit, type TextSelection } from './selection.ts';
import { propsAt } from './type.ts';

const LETTER = String.raw`[\p{L}\p{M}\p{N}_]`, CLOSING = String.raw`[.,;:!?\u2026%)\]}\u00bb\u201d\u2019]`; // these stand right behind a word, with a space behind them
// Who writes so puts no spaces between words.
const CLOSE = String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]`;
const ENDS_WORD = new RegExp(`${LETTER}['\u2019]?$`, 'u'), BEGINS_WORD = new RegExp(`^['\u2019]?${LETTER}`, 'u'), HAS_WORD = new RegExp(LETTER, 'u');
const BEFORE_SPACE = new RegExp(`(?!${CLOSE})(?:${LETTER}|${CLOSING})$`, 'u'), AFTER_SPACE = new RegExp(`^(?!${CLOSE}|${CLOSING}|[-\u2010-\u2015/ ${OBJECT}])[^]`, 'u'), BEGINS_CLOSING = new RegExp(`^${CLOSING}`, 'u');

// The letters of a stretch within a paragraph and those on either side of it, up to the ends of the paragraph. Undefined if there
// is something else between the two.
function look(text: RichText, from: number, to: number): { readonly before: string; readonly inside: string; readonly after: string } | undefined {
  const { index, offset } = blockAt(text, from), block = text.blocks[index];
  if (!isParagraph(block)) return undefined;
  const letters = lettersOf(block), end = offset + to - from, bare = (part: string): string => part.replaceAll(MARKER, '');
  return end > letters.length ? undefined : { before: bare(letters.slice(0, offset)), inside: bare(letters.slice(offset, end)), after: bare(letters.slice(end)) };
}
const areOneWord = (left: string, right: string): boolean => ENDS_WORD.test(left) && BEGINS_WORD.test(right);

// Whether a stretch is one or more words, and nothing of others.
export function isWords(text: RichText, from: number, to: number): boolean {
  const { before = '', inside = '', after = '' } = look(text, from, to) ?? {};
  return HAS_WORD.test(inside) && !inside.includes(OBJECT) && !areOneWord(before, inside) && !areOneWord(inside, after);
}

// What has to go with a stretch so that no space is left over. The same stretch if it is not whole words.
export function withGap(text: RichText, from: number, to: number): { readonly from: number; readonly to: number } {
  const { before = '', after = '' } = isWords(text, from, to) ? look(text, from, to)! : {};
  if (before.endsWith(' ') && (!after || after.startsWith(' ') || BEGINS_CLOSING.test(after)) && isSpace(text, from - 1)) return { from: from - 1, to };
  if (!before && after.startsWith(' ') && isSpace(text, to)) return { from, to: to + 1 };
  return { from, to };
}
const isSpace = (text: RichText, at: number): boolean => look(text, at, at + 1)?.inside === ' '; // and not a marker, with the space beyond it

export interface Spaces {
  readonly before: string;
  readonly after: string;
  readonly skip: number;                   // of the words, `keep` letters are to be put in, after so many
  readonly keep: number;
}

// The spaces that words need where they go in, in place of what is there up to `to`. Those at their own ends do not count.
export function spacesFor(text: RichText, from: number, words: string, to = from): Spaces {
  const own = words.trim(), seen = own.replaceAll(MARKER, ''), at = seen ? look(text, from, to) : undefined;
  if (!at || (from === to && areOneWord(at.before, at.after))) return { before: '', after: '', skip: 0, keep: words.length };
  const space = (left: string, right: string): string => (BEFORE_SPACE.test(left) && AFTER_SPACE.test(right) ? ' ' : '');
  return { before: space(at.before, seen), after: space(seen, at.after), skip: words.indexOf(own), keep: own.length };
}

// ---- commands ----

// What to delete of what is selected: if it is words, with the space that would be left over.
export function selectGap(document: unknown, selection: TextSelection): TextSelection {
  if (isCaret(selection)) return selection;
  const { path, from, to } = rangeOf(document, selection), all = withGap(textOf(document, path), from, to);
  return all.from !== from || all.to !== to ? select(path, all.from, all.to) : selection;
}

// What typing takes the place of. The space behind a word stays, and so does the end of a whole paragraph: a second and a third click
// select them too.
export function typedOver(document: unknown, selection: TextSelection): TextSelection {
  if (isCaret(selection)) return selection;
  const { path, from, to } = rangeOf(document, selection), text = textOf(document, path), { inside = '', after = '' } = look(text, from, to) ?? {}, first = locate(text, from), last = locate(text, to - 1);
  const isWord = /[^ ] $/.test(inside) && /^[^ ]/.test(after) && isSpace(text, to - 1) && isWords(text, from, to - 1);
  const isParagraphs = to - from > 1 && first.offset === 0 && isParagraph(text.blocks[last.index]) && to - 1 === paragraphEnd(text, last.index);
  return isWord || isParagraphs ? { ...selection, ...select(path, from, to - 1) } : selection;
}

// Puts words in place of what is selected, with the spaces they need: `put` does it, with `keep` letters of them after `skip`.
// They are selected afterwards.
export function putWords<D>(document: D, selection: TextSelection, words: string, put: (document: D, selection: TextSelection, skip: number, keep: number) => TextEdit): TextEdit {
  const { path, from, to } = rangeOf(document, selection), text = textOf(document, path), { before, after, skip, keep } = spacesFor(text, from, words, to);
  if (!before && !after) {
    const edit = put(document, selection, skip, keep);
    return { ...edit, selection: { anchor: { path, offset: from }, focus: edit.selection.focus } };
  }
  const space = (letters: string): Insertion[] => (letters ? [insertion(letters, newText(propsAt(text, from)))] : []);
  return chain(document, selection,
    (document, selection) => put(document, selection, skip, keep),
    (_, { focus }) => ({ ops: edited(path, [{ at: from, insert: space(before) }, { at: focus.offset, insert: space(after) }]), selection: select(path, from + before.length, focus.offset + before.length) }));
}
