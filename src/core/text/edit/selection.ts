// What is selected in rich text, wherever it is in a document.
import { get, mapPosition, samePath, type Edit, type Op, type Path, type TextPosition } from '../../document/op.ts';
import type { Patch } from '../delta.ts';
import type { MathSelection } from '../../math/caret.ts';
import type { CharacterProps } from '../properties.ts';
import { blockLength, blockStarts, isParagraph, isRichText, locate, textLength, type BlockPosition, type RichText } from '../text.ts';

// From where the selection began to where its moving end is, the caret. They may be in different texts of the document: the
// body and a cell, or two cells of a table.
export interface TextSelection {
  readonly anchor: TextPosition;
  readonly focus: TextPosition;
  readonly pending?: Patch<CharacterProps>; // formatting chosen at a caret, for what is typed next
  readonly equation?: MathSelection;       // one equation is selected, as a whole; and in it this is, or the caret is there (core/math/edit/writing.ts)
}
export type TextEdit = Edit<TextSelection>;

export interface TextRange {
  readonly path: Path;
  readonly from: number;
  readonly to: number;
}

export const caret = (path: Path, offset: number): TextSelection => ({ anchor: { path, offset }, focus: { path, offset } });
export const select = (path: Path, from: number, to = from): TextSelection => ({ anchor: { path, offset: from }, focus: { path, offset: to } });
export const selectOf = ({ path, from, to }: TextRange): TextSelection => select(path, from, to);

export const isCaret = ({ anchor, focus }: TextSelection): boolean => anchor.offset === focus.offset && samePath(anchor.path, focus.path);

// Where the equation begins that somebody writes in.
export const equationOf = ({ anchor, focus, equation }: TextSelection): TextPosition | undefined =>
  (equation && focus.offset === anchor.offset + 1 && samePath(anchor.path, focus.path) ? anchor : undefined);

export function textOf(document: unknown, path: Path): RichText {
  const text = get(document, path);
  if (!isRichText(text)) throw new TypeError(`There is no text at ${path.join('/')}`);
  return text;
}

// The stretch a selection covers, in the innermost text that both ends are in. An object that one of them is inside of is
// covered as a whole. If they have no text in common, there is only the caret.
export function rangeOf(document: unknown, { anchor, focus }: TextSelection): TextRange {
  if (samePath(anchor.path, focus.path)) return ordered(focus.path, anchor.offset, anchor.offset, focus.offset, focus.offset);
  let shared = 0;
  while (shared < anchor.path.length && shared < focus.path.length && anchor.path[shared] === focus.path[shared]) shared++;
  for (let depth = shared; depth >= 0; depth--) {
    const path = focus.path.slice(0, depth);
    if (!isRichText(get(document, path))) continue;
    const [a, aEnd] = extent(anchor, depth), [b, bEnd] = extent(focus, depth);
    return ordered(path, a, aEnd, b, bEnd);
  }
  return { path: focus.path, from: focus.offset, to: focus.offset };
}

const extent = ({ path, offset }: TextPosition, depth: number): [number, number] =>
  path.length === depth ? [offset, offset] : [path[depth] as number, (path[depth] as number) + 1];
const ordered = (path: Path, a: number, aEnd: number, b: number, bEnd: number): TextRange => ({ path, from: Math.min(a, b), to: Math.max(aEnd, bEnd) });

// The block that a caret is in. What several people did may have left text without a mark before a table: at the end of that, where
// the table begins, the caret is in the text.
export function blockAt(text: RichText, offset: number): BlockPosition {
  const at = locate(text, offset), before = text.blocks[at.index - 1];
  return at.offset === 0 && isParagraph(before) && before.open ? { index: at.index - 1, offset: blockLength(before) } : at;
}

// Whether text without a mark ends there. What is to come after it as a paragraph of its own needs a mark before it.
export function isUnmarkedEnd(text: RichText, offset: number): boolean {
  const at = blockAt(text, offset), block = text.blocks[at.index];
  return isParagraph(block) && block.open === true && at.offset === blockLength(block);
}

// Where the mark of a paragraph is, or its end if it has none.
export function paragraphEnd(text: RichText, index: number): number {
  const block = text.blocks[index]!;
  return blockStarts(text)[index + 1]! - (isParagraph(block) && !block.open ? 1 : 0);
}

// The nearest offset at which a caret can stand: in a paragraph, before its mark. Undefined if there is no paragraph at all.
export function settle(text: RichText, offset: number): number | undefined {
  const { blocks } = text, at = Math.max(0, Math.min(offset, textLength(text)));
  const { index } = blockAt(text, at);
  if (isParagraph(blocks[index])) return Math.min(at, paragraphEnd(text, index));
  const previous = blocks.findLastIndex((block, i) => i < index && isParagraph(block)), next = blocks.findIndex((block, i) => i > index && isParagraph(block));
  if (previous >= 0 && (next < 0 || previous === index - 1)) return paragraphEnd(text, previous);
  return next < 0 ? undefined : blockStarts(text)[next]!;
}

// What a command gives that changes something else than what is selected, which may also be drawings or cells.
export const keeping = <S>(document: unknown, selection: S, ops: readonly Op[]): Edit<S> =>
  ({ ops, selection: ops.length && isInText(selection) ? { ...selection, ...mapSelection(selection, ops, document) } : selection });

function isInText(selection: unknown): selection is TextSelection {
  const { anchor, focus } = (selection ?? {}) as Partial<TextSelection>;
  return anchor?.offset !== undefined && focus?.offset !== undefined;
}

// The selection after operations that did not mean to move it. What is put in at its ends becomes part of it. If what it is
// in goes, it is where that was, for which the document as it was is needed.
export function mapSelection(selection: TextSelection, ops: readonly Op[], document?: unknown): TextSelection {
  const { anchor, focus } = selection;
  const forward = samePath(anchor.path, focus.path) && anchor.offset <= focus.offset;
  // Where letters are moved, the ends of a selection stay beside those that are selected.
  const move = (position: TextPosition, side: -1 | 1): TextPosition | undefined =>
    ops.reduce<TextPosition | undefined>((at, op) => at && mapPosition(at, op, 'move' in op && !isCaret(selection) ? (side < 0 ? 1 : -1) : side), position);
  const around = ({ path }: TextPosition): TextPosition | undefined => {
    for (let depth = path.length - 1; depth > 0; depth--) {
      const at = isRichText(get(document, path.slice(0, depth))) ? move({ path: path.slice(0, depth), offset: path[depth] as number }, -1) : undefined;
      if (at) return at;
    }
    return undefined;
  };
  if (isCaret(selection)) {
    const at = move(focus, 1) ?? around(focus);
    return at ? { ...selection, anchor: at, focus: at } : selection;
  }
  const from = move(anchor, forward ? -1 : 1), to = move(focus, forward ? 1 : -1);
  if (from && to) return { ...selection, anchor: from, focus: to };
  const at = to ?? from ?? around(focus) ?? around(anchor);
  return at ? { ...selection, anchor: at, focus: at } : selection;
}
