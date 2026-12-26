// Fields: putting them in, changing what they ask for, and bringing up to date what they say, which word/fields works out.
import { chain, get, type Op, type Path } from '../../core/document/op.ts';
import { newId, setProps } from '../../core/document/patch.ts';
import { thereIs } from '../../core/error.ts';
import {
  caret, edited, insertedLength, insertion, isCaret, isUnmarkedEnd, mapSelection, markersIn, newMark, piecesIn, rangeOf, Splices, textOf, textsIn,
  type Insertion, type Pair, type TextEdit, type TextSelection,
} from '../../core/text/edit/index.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { embedded, plainText, run, type Inline, type RichText } from '../../core/text/text.ts';
import { mergeField } from '../content.ts';
import { updateFields, type UpdateOptions } from '../fields/index.ts';
import type { FieldEnd, FieldStart, WordDocument } from '../model.ts';
import { cellsAround, rangesOf } from './cells.ts';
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
  return whole(document, { ops, selection: mapSelection(selection, ops, document) });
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
      return { ops, selection: mapSelection(selection, ops, document) };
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

// Works something out in a table. Without a formula it is the sum of the numbers above, or of those to the left if there is none
// right above. `format` is as '#,##0.00'.
export function insertFormula(document: WordDocument, selection: TextSelection, formula?: string, format?: string, facts?: UpdateOptions): TextEdit {
  const place = cellsAround(document, selection.focus.path)[0], above = place && place.row > 0 ? get(document, [...place.table, 'rows', place.row - 1, 'cells', place.cell, 'content']) as RichText | undefined : undefined;
  const sum = above && /\d/.test(plainText(above)) ? 'SUM(ABOVE)' : 'SUM(LEFT)';
  return insertField(document, selection, `=${formula?.replace(/^\s*=/, '') ?? sum}${format === undefined ? '' : ` \\# "${format}"`}`, facts && { facts });
}

// What `mailMerge` fills in from a column of its rows.
export const insertMergeField = (document: WordDocument, selection: TextSelection, column: string, options?: Omit<Parameters<typeof mergeField>[1] & {}, 'props'>): TextEdit =>
  insertFragment(document, selection, open(mergeField(column, { ...options, props: lookAt(document, selection) })));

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
      return { ops, selection: mapSelection(selection, ops, document) };
    },
    (document, selection) => insertReference(document, selection, name, what, facts));
}

// 'Figure 1' in a paragraph of its own under the one with the selection, or above it, ready to say more.
export function insertCaption(document: WordDocument, selection: TextSelection, label: string, text = '', where: 'below' | 'above' = 'below'): TextEdit {
  const { path, to } = rangeOf(document, selection), at = paragraphAt(document, caret(path, to)), style = builtInStyle(document, 'Caption');
  if (!at) return { ops: [], selection };
  const start: FieldStart = { type: 'fieldStart', instruction: `SEQ ${/\s/.test(label) ? `"${label}"` : label} \\* ARABIC` };
  const insert: Insertion[] = [insertion(`${label} `, {}), insertion(start, {}), insertion('1', {}), insertion({ type: 'fieldEnd' } satisfies FieldEnd, {}), ...(text ? [insertion(text, {})] : [])];
  const offset = where === 'below' ? at.end : at.start, before = isUnmarkedEnd(textOf(document, path), offset) ? [newMark()] : [], length = insertedLength([...before, ...insert]);
  return chain(document, selection,
    () => ({ ops: [...style.ops, ...edited(path, [{ at: offset, insert: [...before, ...insert, { insert: '\n', paragraph: { style: style.id } }] }])], selection: caret(path, offset + length) }),
    // The numbers of those after it change too.
    (document, selection) => refreshFields(document, selection, { which: ({ field }) => /^\s*SEQ\b/i.test(field.instruction) }, 'document'));
}

// ---- what they are ----

export function setInstruction(document: WordDocument, selection: TextSelection, path: Path, instruction: string): TextEdit {
  const there = get(document, path) as FieldStart | undefined;
  thereIs(there?.type === 'fieldStart' ? there : undefined, `field at ${path.join('/')}`);
  return { ops: setProps<FieldStart>(document, path, { instruction, code: null }), selection };
}

export const lockFields = (document: WordDocument, selection: TextSelection, locked: boolean): TextEdit =>
  ({ ops: fieldsOf(document, selection).flatMap(({ path }) => setProps<FieldStart>(document, path, { locked: locked || null })), selection });

// Makes fields the text that they show. With 'document' all there are.
export function unlinkFields(document: WordDocument, selection: TextSelection, scope: 'selection' | 'document' = 'selection'): TextEdit {
  const all = scope === 'document' ? [...textsIn(document)].flatMap(({ path, text }) => markersIn(text).pairs.filter(({ embed }) => embed.type === 'fieldStart').map((pair) => asField(path, pair))) : fieldsOf(document, selection);
  const splices = new Splices();
  for (const { path, from, to } of all) splices.add(path.slice(0, -1), { at: from - 1, delete: 1 }, { at: to, delete: 1 });
  const { ops } = splices;
  return whole(document, { ops, selection: mapSelection(selection, ops, document) }); // half of a bookmark may be in the code of one
}
