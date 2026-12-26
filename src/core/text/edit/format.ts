// Formatting: what is in force where the selection is, and changing it.
import type { Op } from '../../document/op.ts';
import { equal } from '../../equal.ts';
import { patch, type Patch } from '../delta.ts';
import type { CharacterProps, ParagraphProps } from '../properties.ts';
import { isEmpty, type Paragraph, type RichText } from '../text.ts';
import type { TextContext } from './context.ts';
import { isMarker } from './markers.ts';
import { selectWord } from './move.ts';
import { edited, paragraphsIn, piecesIn, type ParagraphAt, type Piece, type Splice } from './pieces.ts';
import { blockAt, isCaret, textOf, type TextEdit, type TextRange, type TextSelection } from './selection.ts';
import { propsAt } from './type.ts';

// ---- what is in force ----

export interface Shared<P> {
  readonly props: P;                       // what is the same in all of the selection
  readonly mixed: readonly (keyof P)[];    // what is not
}
export interface Formatting {
  readonly character: Shared<CharacterProps>;
  readonly paragraph: Shared<ParagraphProps>;
}

export function formattingOf<D>(document: D, selection: TextSelection, context: TextContext<D>): Formatting {
  const character = new Common<CharacterProps>(), paragraph = new Common<ParagraphProps>();
  for (const { path, from, to } of context.ranges(document, selection)) {
    const text = textOf(document, path);
    let letters = false, last: Piece | undefined;
    const seen = new Map<Paragraph, Set<CharacterProps>>();
    const add = (piece: Piece): void => {
      const known = seen.get(piece.paragraph!) ?? new Set();
      if (known.has(piece.props)) return;
      seen.set(piece.paragraph!, known.add(piece.props));
      character.add(context.character(document, path, piece.paragraph!, piece.props));
    };
    for (const piece of piecesIn(text, from, to)) {
      if (piece.text !== undefined) (add(piece), letters = true);
      else if (piece.mark || (piece.embed && piece.paragraph && !isMarker(piece.embed))) last = piece;
    }
    if (!letters && last) add(last);
    for (const at of paragraphsIn(text, from, to)) {
      paragraph.add(context.paragraph(document, path, at.paragraph));
      if (from === to) character.add(context.character(document, path, at.paragraph, patch(propsAt(text, from), selection.pending)));
    }
  }
  return { character: character.result, paragraph: paragraph.result };
}

class Common<P extends object> {
  #props: P | undefined;
  readonly #mixed = new Set<keyof P>();

  add(props: P): void {
    if (!this.#props) this.#props = props;
    else if (this.#props !== props) {
      for (const key of new Set([...Object.keys(this.#props), ...Object.keys(props)] as (keyof P)[])) {
        if (!this.#mixed.has(key) && !equal(this.#props[key], props[key])) this.#mixed.add(key);
      }
    }
  }

  get result(): Shared<P> {
    const props = Object.fromEntries(Object.entries(this.#props ?? {}).filter(([key, value]) => value !== undefined && !this.#mixed.has(key as keyof P))) as P;
    return { props, mixed: [...this.#mixed] };
  }
}

// ---- characters ----

// Gives the selected text these properties, those that are null none of their own. At a caret in a word it is the word that
// is meant, elsewhere what is typed next.
export function formatText<D>(document: D, selection: TextSelection, context: TextContext<D>, change: Patch<CharacterProps>): TextEdit {
  return formatEach(document, selection, context, () => change);
}

// The same with a change that depends on what is there.
export function formatEach<D>(document: D, selection: TextSelection, context: TextContext<D>, changeOf: (piece: Piece, range: TextRange) => Patch<CharacterProps>): TextEdit {
  if (!isCaret(selection)) return { ops: formatRanges(document, context.ranges(document, selection), changeOf), selection };
  const { path, offset } = selection.focus, text = textOf(document, path), word = selectWord(document, selection);
  if (word.anchor.offset < offset && offset < word.focus.offset && isWord(text, word)) {
    return { ops: formatRanges(document, [{ path, from: word.anchor.offset, to: word.focus.offset }], changeOf), selection };
  }
  const at = [...paragraphsIn(text, offset, offset)][0];
  if (!at) return { ops: [], selection };
  if (!at.paragraph.content.length && !at.paragraph.open) return { ops: formatRanges(document, [{ path, from: at.start, to: at.end }], changeOf), selection };
  const piece: Piece = { offset, length: 0, props: patch(propsAt(text, offset), selection.pending), text: '', paragraph: at.paragraph, index: at.index };
  return { ops: [], selection: { ...selection, pending: { ...selection.pending, ...changeOf(piece, { path, from: offset, to: offset }) } } };
}

function isWord(text: RichText, { anchor, focus }: TextSelection): boolean {
  for (const { text: letters } of piecesIn(text, anchor.offset, focus.offset)) if (letters && /[\p{L}\p{N}]/u.test(letters)) return true;
  return false;
}

// One operation for a text. A stretch that is all to look the same is formatted as a whole, whether some of it does already or
// not: what others type into it at the same time is then formatted too.
export function formatRanges(document: unknown, ranges: readonly TextRange[], changeOf: (piece: Piece, range: TextRange) => Patch<CharacterProps>): Op[] {
  return ranges.flatMap((range) => {
    const splices: Splice[] = [];
    let changes = false;
    for (const piece of piecesIn(textOf(document, range.path), range.from, range.to)) {
      if (!piece.paragraph) {
        // What stands between paragraphs has no formatting, but does not end the stretch either.
        const last = splices.at(-1);
        if (last) splices.push({ ...last, at: piece.offset, retain: 1 } as Splice);
        continue;
      }
      const change = changeOf(piece, range);
      changes ||= patch(piece.props, change) !== piece.props;
      splices.push({ at: piece.offset, retain: piece.length, props: change });
    }
    return changes ? edited(range.path, splices.filter((splice) => !('props' in splice) || !isEmpty(splice.props!))) : [];
  });
}

// What takes away formatting that a style brings.
export const OFF: { readonly [K in keyof CharacterProps]?: CharacterProps[K] } = { underline: 'none', strike: 'none', caps: 'none', script: 'normal' };

// What there are buttons for, by the names that the commands of all applications know.
export const TOGGLES = {
  bold: { bold: true },
  italic: { italic: true },
  underline: { underline: 'single' },
  strike: { strike: 'single' },
  doubleStrike: { strike: 'double' },
  superscript: { script: 'super' },
  subscript: { script: 'sub' },
  smallCaps: { caps: 'small' },
  allCaps: { caps: 'all' },
  hidden: { hidden: true },
  shadow: { shadow: true },
  emboss: { emboss: true },
  engrave: { engrave: true },
} as const satisfies Readonly<Record<string, CharacterProps>>;
export type Toggle = keyof typeof TOGGLES;

// Whether a button is to look pressed.
export function isOn({ character: { props, mixed } }: Formatting, what: Toggle): boolean {
  const [key, value] = Object.entries(TOGGLES[what])[0] as [keyof CharacterProps, unknown];
  return !mixed.includes(key) && props[key] === value;
}

// Switches formatting such as `{ bold: true }` on, or off if all of the selected text has it. Off means off even where the
// style would have it on.
export function toggleText<D>(document: D, selection: TextSelection, context: TextContext<D>, on: CharacterProps): TextEdit {
  const keys = Object.keys(on) as (keyof CharacterProps)[], has = (props: CharacterProps): boolean => equal(props[keys[0]!], on[keys[0]!]);
  const { props, mixed } = formattingOf(document, wordOr(document, selection), context).character;
  const off = has(props) && !mixed.includes(keys[0]!);
  return formatEach(document, selection, context, (piece, { path }) => {
    const plain = context.character(document, path, piece.paragraph!, patch(piece.props, Object.fromEntries(keys.map((key) => [key, null]))));
    return Object.fromEntries(keys.map((key) => {
      const inherited = equal(plain[key], on[key]);
      return [key, off ? (inherited ? OFF[key] ?? false : null) : inherited ? null : on[key]];
    }));
  });
}

// The word around a caret, where formatting goes to it.
function wordOr(document: unknown, selection: TextSelection): TextSelection {
  if (!isCaret(selection)) return selection;
  const word = selectWord(document, selection), { offset, path } = selection.focus;
  return word.anchor.offset < offset && offset < word.focus.offset && isWord(textOf(document, path), word) ? word : selection;
}

// ---- paragraphs ----

export function formatParagraphs<D>(document: D, selection: TextSelection, context: TextContext<D>, change: Patch<ParagraphProps> | ((at: ParagraphAt, range: TextRange) => Patch<ParagraphProps>)): TextEdit {
  return { ops: formatParagraphRanges(document, context.ranges(document, selection), typeof change === 'function' ? change : () => change), selection };
}

// All of a paragraph is retained, not only its mark: if someone divides it meanwhile, both parts are formatted.
export function formatParagraphRanges(document: unknown, ranges: readonly TextRange[], changeOf: (at: ParagraphAt, range: TextRange) => Patch<ParagraphProps>): Op[] {
  return ranges.flatMap((range) => {
    const splices: Splice[] = [];
    for (const at of paragraphsIn(textOf(document, range.path), range.from, range.to)) {
      const change = at.paragraph.open ? {} : changeOf(at, range);
      if (patch(at.paragraph.props, change) !== at.paragraph.props) splices.push({ at: at.start, retain: at.end - at.start, paragraph: change });
    }
    return edited(range.path, splices);
  });
}

// ---- taking it away ----

// What is not formatting, though it is among the properties.
export const CONTENT: readonly (keyof CharacterProps)[] = ['link', 'inserted', 'deleted', 'movedFrom', 'movedTo', 'formatChange', 'language', 'languageEastAsian', 'languageComplex', 'rtl', 'extra'];
const STRUCTURE: readonly (keyof ParagraphProps)[] = ['section', 'formatChange', 'rtl', 'extra'];

export const removeAll = <P extends object>(props: P, keep: readonly (keyof P)[]): Patch<P> =>
  Object.fromEntries(Object.keys(props).filter((key) => !keep.includes(key as keyof P)).map((key) => [key, null])) as Patch<P>;
export const plainCharacter = (props: CharacterProps, ...keep: (keyof CharacterProps)[]): Patch<CharacterProps> => removeAll(props, [...CONTENT, ...keep]);
export const plainParagraph = (props: ParagraphProps, ...keep: (keyof ParagraphProps)[]): Patch<ParagraphProps> => removeAll(props, [...STRUCTURE, ...keep]);

// Back to what the default style says: characters, paragraphs, or both.
export function clearFormatting<D>(document: D, selection: TextSelection, context: TextContext<D>, what: 'character' | 'paragraph' | 'all' = 'all'): TextEdit {
  const ranges = context.ranges(document, selection);
  const paragraphs = what === 'character' ? [] : formatParagraphRanges(document, ranges, ({ paragraph }) => plainParagraph(paragraph.props));
  // Of a paragraph that is made plain, all of the text is.
  const texts = what === 'all' ? ranges.map((range) => (range.from === range.to ? wholeParagraph(document, range) : range)) : ranges;
  const characters = what === 'paragraph' ? [] : formatRanges(document, texts, ({ props }) => plainCharacter(props));
  return { ops: [...paragraphs, ...characters], selection: { anchor: selection.anchor, focus: selection.focus } };
}

function wholeParagraph(document: unknown, { path, from }: TextRange): TextRange {
  const text = textOf(document, path), at = [...paragraphsIn(text, from, from)][0];
  return at ? { path, from: at.start, to: at.end } : { path, from, to: from + (blockAt(text, from).offset ? 0 : 1) };
}
