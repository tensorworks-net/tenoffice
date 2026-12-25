// The format painter: how a piece of text looks, for another to look the same. And where text looks alike.
import { chain, get, type Path } from '../../document/op.ts';
import { equal } from '../../equal.ts';
import { patch, type Patch } from '../delta.ts';
import type { CharacterProps, ParagraphProps } from '../properties.ts';
import type { TextContext } from './context.ts';
import { CONTENT, formatEach, formatParagraphRanges, OFF, plainCharacter, plainParagraph } from './format.ts';
import { isMarker } from './markers.ts';
import { paragraphsIn, piecesIn, type Piece } from './pieces.ts';
import { paragraphEnd, rangeOf, textOf, type TextEdit, type TextRange, type TextSelection } from './selection.ts';
import { textsIn } from './walk.ts';

export interface TextLook {
  readonly style?: string;                 // of the characters
  readonly character: CharacterProps;      // with all that comes from styles
  readonly paragraph?: ParagraphProps;     // what it has of its own. Undefined: only a part of a paragraph was selected
}

// The look of the first letter that is selected, or of the one at the caret, and of its paragraph if all of that is meant.
export function copyLook<D>(document: D, selection: TextSelection, context: TextContext<D>): TextLook | undefined {
  for (const { path, from, to } of context.ranges(document, selection)) {
    const text = textOf(document, path), [at, ...more] = paragraphsIn(text, from, to);
    if (!at) continue;
    const { paragraph, start, end } = at, around = [...piecesIn(text, start, end)].filter(isLetters);
    const piece = around.find(({ offset, length }) => offset + length > from) ?? around.at(-1), props = piece?.props ?? paragraph.mark ?? {};
    return {
      ...(props.style !== undefined && { style: props.style }), character: context.character(document, path, paragraph, props),
      ...((from === to || to >= end || more.length > 0) && !paragraph.open && { paragraph: ownLook(paragraph.props, plain) }),
    };
  }
  return undefined;
}
const isLetters = ({ text }: Piece): boolean => text !== undefined;

// Those properties that are formatting, by what would take them away.
const ownLook = <P extends object>(props: P, taken: (props: P) => Patch<P>): P => Object.fromEntries(Object.keys(taken(props)).map((key) => [key, props[key as keyof P]])) as P;
const plain = (props: ParagraphProps): Patch<ParagraphProps> => plainParagraph(props, 'frame'); // a frame is a place, as of a drop cap

// Makes the selected text look like that: the word at a caret, or the text; and paragraphs, unless only a part of one is selected.
export function applyLook<D>(document: D, selection: TextSelection, context: TextContext<D>, look: TextLook): TextEdit {
  return chain(document, selection,
    (document, selection) => ({ ops: look.paragraph ? formatParagraphRanges(document, wholeParagraphs(document, selection, context), ({ paragraph }) => ({ ...plain(paragraph.props), ...look.paragraph })) : [], selection }),
    (document, selection) => {
      // A letter gets only what its paragraph does not give it already.
      const paths = new Map(context.ranges(document, selection).flatMap(({ path, from, to }) => [...paragraphsIn(textOf(document, path), from, to)].map(({ paragraph }) => [paragraph, path] as const)));
      return formatEach(document, selection, context, ({ props, paragraph }) => {
        const clean = { ...plainCharacter(props), style: look.style ?? null }, given = context.character(document, paths.get(paragraph!)!, paragraph!, patch(props, clean));
        return { ...clean, ...explicit(given, look.character) };
      });
    });
}

function wholeParagraphs<D>(document: D, selection: TextSelection, context: TextContext<D>): TextRange[] {
  return context.ranges(document, selection).filter(({ path, from, to }) => {
    const text = textOf(document, path), [at, ...more] = paragraphsIn(text, from, to);
    return at !== undefined && (from === to || more.length > 0 || to >= at.end || (from <= at.start && to === paragraphEnd(text, at.index)));
  });
}

// What to say of a letter that looks like this for it to look like that.
function explicit(from: CharacterProps, to: CharacterProps): Patch<CharacterProps> {
  const change: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)] as (keyof CharacterProps)[])) {
    if (key === 'style' || CONTENT.includes(key) || equal(from[key], to[key])) continue;
    change[key] = to[key] ?? OFF[key] ?? (key === 'color' ? { auto: true } : typeof from[key] === 'boolean' ? false : null);
  }
  return change as Patch<CharacterProps>;
}

// ---- alike ----

// Where text has the same style and the same formatting of its own as where the selection begins, in the texts below a path.
// `formatRanges` and `formatParagraphRanges` change all of these places at once.
export function similarText(document: unknown, selection: TextSelection, within: Path = []): TextRange[] {
  const { path, from } = rangeOf(document, selection), result: TextRange[] = [];
  const own = [...piecesIn(textOf(document, path), 0, Infinity)].find((piece) => !piece.embed && piece.offset + piece.length > from);
  if (!own) return [];
  const same = alike(own);
  for (const { path, text } of textsIn(get(document, within), within)) {
    let from = -1, to = -1;
    const end = (): void => { if (from >= 0) result.push({ path, from, to }); from = -1; };
    for (const piece of piecesIn(text, 0, Infinity)) {
      if (piece.embed && isMarker(piece.embed)) continue;
      if (piece.embed || !same(piece)) end();
      else {
        if (from < 0) from = piece.offset;
        to = piece.offset + piece.length;
      }
    }
    end();
  }
  return result;
}

const alike = (own: Piece): ((piece: Piece) => boolean) => {
  const character = ownLook(own.props, plainCharacter), paragraph = ownLook(own.paragraph!.props, plainParagraph);
  return (piece) => equal(ownLook(piece.props, plainCharacter), character) && equal(ownLook(piece.paragraph!.props, plainParagraph), paragraph);
};
