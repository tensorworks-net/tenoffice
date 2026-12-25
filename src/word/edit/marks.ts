// Links and bookmarks: what points somewhere, and the places that can be pointed to. And markers around a selection in general.
import { chain, samePath, type Op } from '../../core/document/op.ts';
import { newId } from '../../core/document/patch.ts';
import { equal } from '../../core/equal.ts';
import {
  edited, formatRanges, isCaret, isMarker, mapSelection, markersIn, piecesIn, rangeOf, select, settle, textOf, textsIn, typeText, type Splice, type TextEdit, type TextRange, type TextSelection,
} from '../../core/text/edit/index.ts';
import type { CharacterProps, Hyperlink } from '../../core/text/properties.ts';
import { textLength, type Embed } from '../../core/text/text.ts';
import { linkOf } from '../fields/instruction.ts';
import type { BookmarkEnd, BookmarkStart, FieldStart, WordDocument } from '../model.ts';
import { cellsIn, contentPath, rangesOf, selectedCells } from './cells.ts';
import { builtInStyle } from './context.ts';
import { whole } from './whole.ts';

// ---- markers ----

// A start and an end around what is selected. Between paragraphs there is no place for them, so they go into the nearest.
export function surround(document: WordDocument, selection: TextSelection, start: Embed, end: Embed): Op[] {
  const [first, last] = endsOf(document, selection), text = textOf(document, last.path);
  const from = settle(textOf(document, first.path), first.from) ?? first.from, to = settle(text, last.to >= textLength(text) ? last.to - 1 : last.to) ?? last.to;
  const opened: Splice = { at: from, insert: [{ insert: start }] }, closed: Splice = { at: to, insert: [{ insert: end }] };
  return samePath(first.path, last.path) ? edited(first.path, [opened, { ...closed, at: Math.max(from, to) }]) : [...edited(first.path, [opened]), ...edited(last.path, [closed])];
}

// What is selected, or the first and the last of several cells.
function endsOf(document: WordDocument, selection: TextSelection): readonly [TextRange, TextRange] {
  const cells = selectedCells(document, selection), all = cells?.several && cells.path.length < selection.anchor.path.length ? [...cellsIn(cells)] : [];
  const [first, last] = [all[0], all.at(-1)].map((cell): TextRange => {
    if (!cell) return rangeOf(document, selection);
    const path = contentPath({ table: cells!.path, ...cell });
    return { path, from: 0, to: textLength(textOf(document, path)) };
  });
  return [first!, last!];
}

// What the two of a pair have in common that may be in two texts; those of fields and controls are always in one.
export const markerKey = (embed: Embed & { readonly id?: string }): string | undefined =>
  (embed.id === undefined || !isMarker(embed) || /^(?:field|control)/.test(embed.type) ? undefined : `${embed.type.replace(/(?:Start|End)$/, '')} ${embed.id}`);

// Takes out markers, wherever they are.
export function removeMarkers(document: WordDocument, isOne: (embed: Embed) => boolean): Op[] {
  // From the last text to the first, for one text may be in another.
  return [...textsIn(document)].reverse().flatMap(({ path, text }) => {
    const { pairs, loose } = markersIn(text), splices: Splice[] = [];
    for (const { start, end, embed } of pairs) if (isOne(embed)) splices.push({ at: start, delete: 1 }, { at: end, delete: 1 });
    for (const { offset, embed } of loose) if (isOne(embed)) splices.push({ at: offset, delete: 1 });
    return edited(path, splices);
  });
}

// ---- links ----

export interface LinkAt extends TextRange {
  readonly link: Hyperlink;
  readonly field?: { readonly start: number; readonly end: number }; // it is a HYPERLINK field, which is this
}

// The link that a selection is in or begins in, with all the text that has it.
export function linkAt(document: WordDocument, selection: TextSelection): LinkAt | undefined {
  const { path, from, to } = rangeOf(document, selection), text = textOf(document, path);
  const field = markersIn(text).pairs.findLast(({ start, end, embed }) => embed.type === 'fieldStart' && start < Math.max(to, from + 1) && end >= from && linkOf((embed as FieldStart).instruction));
  if (field) return { path, from: field.start + 1, to: field.end, link: linkOf((field.embed as FieldStart).instruction)!, field: { start: field.start, end: field.end } };
  const pieces = [...piecesIn(text, 0, Infinity)];
  let at = pieces.findIndex(({ offset, length, props }) => props.link && offset <= from && offset + length > from);
  if (at < 0 && from === to) at = pieces.findIndex(({ offset, length, props }) => props.link && offset + length === from);
  if (at < 0) return undefined;
  const { link } = pieces[at]!.props, same = (index: number): boolean => equal(pieces[index]?.props.link, link);
  let first = at, last = at;
  while (same(first - 1)) first--;
  while (same(last + 1)) last++;
  return { path, from: pieces[first]!.offset, to: pieces[last]!.offset + pieces[last]!.length, link: link! };
}

const quoted = (text: string): string => `"${text.replace(/(["\\])/g, '\\$1')}"`;
export const hyperlinkInstruction = ({ url, anchor, tooltip, target }: Hyperlink): string =>
  ['HYPERLINK', ...(url ? [quoted(url)] : []), ...(anchor ? ['\\l', quoted(anchor)] : []), ...(tooltip ? ['\\o', quoted(tooltip)] : []), ...(target ? ['\\t', quoted(target)] : [])].join(' ');

// Makes the selection a link. A caret in one changes it, elsewhere it gets a new one, that says `text` or the address. Null: no link.
export function setLink(document: WordDocument, selection: TextSelection, link: Hyperlink | null, text?: string): TextEdit {
  const there = isCaret(selection) ? linkAt(document, selection) : undefined, style = builtInStyle(document, 'Hyperlink');
  const isStyled = (props: CharacterProps): boolean => props.style === style.id;
  if (there?.field) {
    if (link) return { ops: [{ path: [...there.path, there.field.start, 'instruction'], set: hyperlinkInstruction(link) }], selection };
    const off = formatRanges(document, [there], ({ props }) => (isStyled(props) ? { style: null } : {}));
    return whole(document, { ops: [...off, ...edited(there.path, [{ at: there.field.start, delete: 1 }, { at: there.field.end, delete: 1 }])], selection: moveBack(selection, there.field) });
  }
  if (!link) {
    const ranges = there ? [there] : rangesOf(document, selection);
    return { ops: formatRanges(document, ranges, ({ props }) => (props.link ? { link: null, ...(isStyled(props) && { style: null }) } : {})), selection };
  }
  if (there) return { ops: formatRanges(document, [there], () => ({ link })), selection };
  if (!isCaret(selection)) return { ops: [...style.ops, ...formatRanges(document, rangesOf(document, selection), ({ mark }) => (mark ? {} : { link, style: style.id }))], selection };
  const { ops, selection: after } = typeText(document, { ...selection, pending: { ...selection.pending, link, style: style.id } }, text ?? link.url ?? link.anchor ?? '');
  return { ops: ops.length ? [...style.ops, ...ops] : [], selection: after };
}

const moveBack = (selection: TextSelection, { start, end }: { readonly start: number; readonly end: number }): TextSelection => {
  const place = <P extends { readonly offset: number }>(at: P): P => ({ ...at, offset: at.offset - (at.offset > start ? 1 : 0) - (at.offset > end ? 1 : 0) });
  return { ...selection, anchor: place(selection.anchor), focus: place(selection.focus) };
};

// ---- bookmarks ----

export interface BookmarkAt extends TextRange {
  readonly name: string;
  readonly id: string;
}

// All bookmarks, in the order of the document. One whose end is in another text is where it starts.
// Only where there are texts: a document may have thousands of lists.
export function bookmarksIn({ body, headers, comments, noteSeparators }: WordDocument): BookmarkAt[] {
  return [...textsIn({ body, headers, comments, noteSeparators })].flatMap(({ path, text }) => {
    const { pairs, loose } = markersIn(text), one = (embed: Embed, from: number, to: number): BookmarkAt[] => {
      const { type, id, name } = embed as BookmarkStart;
      return type === 'bookmarkStart' ? [{ path, from, to, name, id }] : [];
    };
    return [...pairs.flatMap(({ start, end, embed }) => one(embed, start + 1, end)), ...loose.flatMap(({ offset, embed }) => one(embed, offset + 1, offset + 1))].sort((a, b) => a.from - b.from);
  });
}

export const findBookmark = (document: WordDocument, name: string): BookmarkAt | undefined =>
  bookmarksIn(document).find((bookmark) => bookmark.name.toLowerCase() === name.toLowerCase());

export function goToBookmark(document: WordDocument, name: string): TextSelection | undefined {
  const found = findBookmark(document, name);
  return found && select(found.path, found.from, found.to);
}

// Letters, digits and underscores, not a digit first, 40 at most: Word takes no others.
export const isBookmarkName = (name: string): boolean => /^[\p{L}_][\p{L}\p{M}\p{N}_]{0,39}$/u.test(name);

// A name that is taken goes to the new place.
export function addBookmark(document: WordDocument, selection: TextSelection, name: string): TextEdit {
  if (!isBookmarkName(name)) throw new RangeError(`Not a name for a bookmark: ${name}`);
  const id = newId('b'), start: BookmarkStart = { type: 'bookmarkStart', id, name }, end: BookmarkEnd = { type: 'bookmarkEnd', id };
  return chain(document, selection,
    (document, selection) => withSelection(selection, removeBookmark(document, name)),
    (document, selection) => withSelection(selection, surround(document, selection, start, end)));
}

export function removeBookmark(document: WordDocument, name: string): Op[] {
  const known = findBookmark(document, name);
  return known ? removeMarkers(document, (embed) => embed.type.startsWith('bookmark') && (embed as BookmarkStart).id === known.id) : [];
}

const withSelection = (selection: TextSelection, ops: readonly Op[]): TextEdit => ({ ops, selection: mapSelection(selection, ops) });
