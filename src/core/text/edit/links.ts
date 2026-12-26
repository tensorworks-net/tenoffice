// Links that are a property of the text they are on. Word has another kind besides, see word/edit/marks.ts.
import type { Hyperlink } from '../properties.ts';
import { equal } from '../../equal.ts';
import type { TextContext } from './context.ts';
import { formatRanges } from './format.ts';
import { piecesIn } from './pieces.ts';
import { isCaret, rangeOf, textOf, type TextEdit, type TextRange, type TextSelection } from './selection.ts';
import { typeText } from './type.ts';

export interface LinkAt extends TextRange { readonly link: Hyperlink }

// The link that a selection is in or begins in, with all the text that has it.
export function linkAt(document: unknown, selection: TextSelection): LinkAt | undefined {
  const { path, from, to } = rangeOf(document, selection), pieces = [...piecesIn(textOf(document, path), 0, Infinity)];
  let at = pieces.findIndex(({ offset, length, props }) => props.link && offset <= from && offset + length > from);
  if (at < 0 && from === to) at = pieces.findIndex(({ offset, length, props }) => props.link && offset + length === from);
  if (at < 0) return undefined;
  const { link } = pieces[at]!.props, same = (index: number): boolean => equal(pieces[index]?.props.link, link);
  let first = at, last = at;
  while (same(first - 1)) first--;
  while (same(last + 1)) last++;
  return { path, from: pieces[first]!.offset, to: pieces[last]!.offset + pieces[last]!.length, link: link! };
}

// Makes the selection a link. A caret in one changes it, elsewhere it gets a new one, that says `text` or the address. Null: no link.
export function setLink<D>(document: D, selection: TextSelection, context: TextContext<D>, link: Hyperlink | null, text?: string): TextEdit {
  const there = isCaret(selection) ? linkAt(document, selection) : undefined;
  if (there || !link || !isCaret(selection)) {
    return { ops: formatRanges(document, there ? [there] : context.ranges(document, selection), ({ mark, props }) => (link ? (mark ? {} : { link }) : props.link ? { link: null } : {})), selection };
  }
  return typeText(document, { ...selection, pending: { ...selection.pending, link } }, text ?? link.url ?? link.anchor ?? '');
}
