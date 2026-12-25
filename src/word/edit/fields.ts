// Fields: putting them in, changing what they ask for, and bringing up to date what they say, which word/fields works out.
import { chain, type Op, type Path } from '../../core/document/op.ts';
import { newId, setProps } from '../../core/document/patch.ts';
import {
  caret, edited, insertion, isCaret, mapSelection, markersIn, piecesIn, rangeOf, textOf, textsIn, type Insertion, type Pair, type TextEdit, type TextSelection,
} from '../../core/text/edit/index.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { embedded, paragraph, run, type Block, type Inline, type RichText } from '../../core/text/text.ts';
import { updateFields, type UpdateOptions } from '../fields/index.ts';
import type { ControlEnd, ControlStart, FieldEnd, FieldStart, WordDocument } from '../model.ts';
import { rangesOf } from './cells.ts';
import { builtInStyle } from './context.ts';
import { addBookmark, isBookmarkName } from './marks.ts';
import { paragraphAt } from './text.ts';
import { insertFragment, whole } from './whole.ts';

// ---- which one ----

export interface FieldAt {
  readonly path: Path;                     // of its start
  readonly field: FieldStart;
  readonly from: number;                   // its result
  readonly to: number;
}

const asField = (path: Path, { start, end, embed }: Pair): FieldAt => ({ path: [...path, start], field: embed as FieldStart, from: start + 1, to: end });

// The innermost field a selection is in.
export function fieldAt(document: WordDocument, selection: TextSelection): FieldAt | undefined {
  const { path, from, to } = rangeOf(document, selection);
  const pair = markersIn(textOf(document, path)).pairs.findLast(({ start, end, embed }) => embed.type === 'fieldStart' && start <= from && end + 1 >= to && (from < to || (start < from && from <= end)));
  return pair && asField(path, pair);
}

// All that a selection touches: those in it, or the one it is in.
function fieldsOf(document: WordDocument, selection: TextSelection): FieldAt[] {
  if (isCaret(selection)) return [fieldAt(document, selection)].filter((field) => field !== undefined);
  return rangesOf(document, selection).flatMap(({ path, from, to }) =>
    markersIn(textOf(document, path)).pairs.filter(({ start, end, embed }) => embed.type === 'fieldStart' && start < to && end >= from).map((pair) => asField(path, pair)));
}

// ---- up to date ----

// F9: the fields of the selection, or with 'document' all. What they need to know of the world, and pages, is in `facts`.
export function refreshFields(document: WordDocument, selection: TextSelection, facts: UpdateOptions = {}, scope: 'selection' | 'document' = 'selection'): TextEdit {
  const chosen = scope === 'selection' ? new Set(fieldsOf(document, selection).map(({ field }) => field)) : undefined;
  if (chosen && !chosen.size) return { ops: [], selection };
  const { ops } = updateFields(document, { ...facts, ...(chosen && { which: ({ field }) => chosen.has(field) && !field.locked }) });
  return whole(document, { ops, selection: mapSelection(selection, ops) });
}

// ---- putting them in ----

// 'PAGE \* roman', with what it is to say until it is known; what can be worked out now is.
export function insertField(document: WordDocument, selection: TextSelection, instruction: string, { result = '', props, facts = {}, ...more }: Partial<Omit<FieldStart, 'type' | 'instruction'>> & { readonly result?: string; readonly props?: CharacterProps; readonly facts?: UpdateOptions } = {}): TextEdit {
  const start: FieldStart = { type: 'fieldStart', instruction, ...more };
  return chain(document, selection,
    (document, selection) => {
      const look = props ?? lookAt(document, selection);
      return insertFragment(document, selection, open([embedded(start, look), ...(result ? [run(result, look)] : []), embedded({ type: 'fieldEnd' } satisfies FieldEnd, look)]));
    },
    (document, selection) => {
      const { ops } = updateFields(document, { ...facts, which: ({ field }) => field === start });
      return { ops, selection: mapSelection(selection, ops) };
    });
}

const open = (content: readonly Inline[]): RichText => ({ blocks: [{ type: 'paragraph', props: {}, content, open: true }] });

// The formatting that text typed there would have.
function lookAt(document: WordDocument, selection: TextSelection): CharacterProps {
  const { path, from } = rangeOf(document, selection), text = textOf(document, path), at = paragraphAt(document, caret(path, from));
  const before = at && [...piecesIn(text, at.start, from)].findLast((piece) => piece.text !== undefined && !piece.props.link);
  const { style: _, ...look } = before?.props ?? at?.paragraph.mark ?? {};
  return { ...look, ...(before?.props.style !== undefined && { style: before.props.style }), ...clean(selection.pending) };
}
const clean = (pending: TextSelection['pending']): CharacterProps => Object.fromEntries(Object.entries(pending ?? {}).filter(([, value]) => value !== null)) as CharacterProps;

// 'Page 2 of 7', with the letters in place of # the number and ## how many there are.
export function insertPageNumber(document: WordDocument, selection: TextSelection, pattern = '#', format = ''): TextEdit {
  const switches = format ? ` \\* ${format}` : '', parts = pattern.split(/(##|#)/).filter(Boolean), look = lookAt(document, selection);
  const start = (name: string): FieldStart => ({ type: 'fieldStart', instruction: name + switches }), end: FieldEnd = { type: 'fieldEnd' };
  const field = (name: string): Inline[] => [embedded(start(name), look), run('1', look), embedded(end, look)];
  return insertFragment(document, selection, open(parts.flatMap((part) => (part === '#' ? field('PAGE') : part === '##' ? field('NUMPAGES') : [run(part, look)]))));
}

export type ReferenceTo = 'text' | 'page' | 'number' | 'position';
const REFERENCES: Readonly<Record<ReferenceTo, (name: string) => string>> = {
  text: (name) => `REF ${name} \\h`, page: (name) => `PAGEREF ${name} \\h`, number: (name) => `REF ${name} \\r \\h`, position: (name) => `REF ${name} \\p \\h`,
};

// Says what a bookmark has in it, or where it is.
export const insertReference = (document: WordDocument, selection: TextSelection, bookmark: string, what: ReferenceTo = 'text', facts?: UpdateOptions): TextEdit =>
  insertField(document, selection, REFERENCES[what](bookmark), facts && { facts });

// The same for any paragraph, such as a heading: it gets a bookmark if it has none for this.
export function insertReferenceTo(document: WordDocument, selection: TextSelection, target: TextSelection, what: ReferenceTo = 'text', facts?: UpdateOptions): TextEdit {
  const { path } = target.focus, at = paragraphAt(document, target);
  if (!at) return { ops: [], selection };
  const known = markersIn(textOf(document, path)).pairs.find(({ start, end, embed }) => start >= at.start && end < at.end && /^_Ref/.test((embed as { name?: string }).name ?? ''));
  const name = known ? (known.embed as { name?: string }).name! : `_Ref${newId('').slice(0, 9)}`;
  const all: TextSelection = { anchor: { path, offset: at.start }, focus: { path, offset: at.end - 1 } };
  return chain(document, selection,
    (document, selection) => {
      const ops = known || !isBookmarkName(name) ? [] : addBookmark(document, all, name).ops;
      return { ops, selection: mapSelection(selection, ops) };
    },
    (document, selection) => insertReference(document, selection, name, what, facts));
}

// 'Figure 1' in a paragraph of its own under the one with the selection, or above it, ready to say more.
export function insertCaption(document: WordDocument, selection: TextSelection, label: string, text = '', where: 'below' | 'above' = 'below'): TextEdit {
  const { path, to } = rangeOf(document, selection), at = paragraphAt(document, caret(path, to)), style = builtInStyle(document, 'Caption');
  if (!at) return { ops: [], selection };
  const start: FieldStart = { type: 'fieldStart', instruction: `SEQ ${/\s/.test(label) ? `"${label}"` : label} \\* ARABIC` };
  const insert: Insertion[] = [insertion(`${label} `, {}), insertion(start, {}), insertion('1', {}), insertion({ type: 'fieldEnd' } satisfies FieldEnd, {}), ...(text ? [insertion(text, {})] : [])];
  const offset = where === 'below' ? at.end : at.start, length = insert.reduce((sum, item) => sum + (typeof item.insert === 'string' ? item.insert.length : 1), 0);
  return chain(document, selection,
    () => ({ ops: [...style.ops, ...edited(path, [{ at: offset, insert: [...insert, { insert: '\n', paragraph: { style: style.id } }] }])], selection: caret(path, offset + length) }),
    // The numbers of those after it change too.
    (document, selection) => refreshFields(document, selection, { which: ({ field }) => /^\s*SEQ\b/i.test(field.instruction) }, 'document'));
}

export interface ContentsOptions {
  readonly title?: string;                 // above it. '': none
  readonly instruction?: string;
  readonly facts?: UpdateOptions;          // with `paginate`, or it cannot be made yet
}

// A table of contents at the selection, in a content control as Word has it.
export function insertContents(document: WordDocument, selection: TextSelection, { title = 'Contents', instruction = 'TOC \\o "1-3" \\h \\z \\u', facts = {} }: ContentsOptions = {}): TextEdit {
  const heading = title ? builtInStyle(document, 'TOCHeading') : undefined, start: FieldStart = { type: 'fieldStart', instruction, dirty: true };
  const control: ControlStart = { type: 'controlStart', block: true, kind: 'gallery' }, end: ControlEnd = { type: 'controlEnd', block: true };
  const blocks = [
    control as Block, ...(heading ? [paragraph(title, { style: heading.id })] : []), paragraph([embedded(start), run('Update this field to see the contents.')]), paragraph([embedded({ type: 'fieldEnd' } satisfies FieldEnd)]), end as Block,
  ];
  return chain(document, selection,
    (document, selection) => {
      const { ops, selection: after } = insertFragment(document, selection, { blocks });
      return { ops: [...heading?.ops ?? [], ...ops], selection: after };
    },
    (document, selection) => {
      const { ops } = updateFields(document, { ...facts, which: ({ field, within }) => field === start || within?.field === start });
      return { ops, selection: mapSelection(selection, ops) };
    });
}

// ---- what they are ----

export const setInstruction = (document: WordDocument, path: Path, instruction: string): Op[] => setProps<FieldStart>(document, path, { instruction, code: null });

export const lockFields = (document: WordDocument, selection: TextSelection, locked: boolean): TextEdit =>
  ({ ops: fieldsOf(document, selection).flatMap(({ path }) => setProps<FieldStart>(document, path, { locked: locked || null })), selection });

// Makes fields the text that they show. With 'document' all there are.
export function unlinkFields(document: WordDocument, selection: TextSelection, scope: 'selection' | 'document' = 'selection'): TextEdit {
  const all = scope === 'document' ? [...textsIn(document)].flatMap(({ path, text }) => markersIn(text).pairs.filter(({ embed }) => embed.type === 'fieldStart').map((pair) => asField(path, pair))) : fieldsOf(document, selection);
  const byText = new Map<string, { path: Path; at: number[] }>();
  for (const { path, from, to } of all) {
    const holder = path.slice(0, -1), key = holder.join('/');
    byText.set(key, { path: holder, at: [...(byText.get(key)?.at ?? []), from - 1, to] });
  }
  // Inner texts first: they are where they are for as long as those around them do not change.
  const ops = [...byText.values()].sort((a, b) => b.path.length - a.path.length).flatMap(({ path, at }) => edited(path, at.map((offset) => ({ at: offset, delete: 1 }))));
  return whole(document, { ops, selection: mapSelection(selection, ops) }); // half of a bookmark may be in the code of one
}
