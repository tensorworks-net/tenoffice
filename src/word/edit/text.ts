// Typing in a Word document: the common commands, and what Word does differently in lists, cells, fields and content controls.
import { chain, type Path } from '../../core/document/op.ts';
import { setProps } from '../../core/document/patch.ts';
import { entryOf } from '../../core/entries.ts';
import {
  caret, deleteBackward as backward, deleteForward as forward, deleteSelection as deleteText, deletion, edited, isCaret, markersIn, pairAround, paragraphEnd, paragraphsIn,
  rangeOf, select, splitParagraph, stepFrom, textOf, typeText as type, type Pair, type ParagraphAt, type TextEdit, type TextSelection, type Unit,
} from '../../core/text/edit/index.ts';
import type { Patch } from '../../core/text/delta.ts';
import { NO_LIST, type ParagraphProps } from '../../core/text/properties.ts';
import { COLUMN_BREAK, embedAt, LINE_BREAK, PAGE_BREAK, textLength, type RichText } from '../../core/text/text.ts';
import { fieldName } from '../fields/instruction.ts';
import type { ControlStart, FieldStart, WordDocument } from '../model.ts';
import { listOf } from '../resolve/paragraph.ts';
import { cellsAround, cellsIn, contentPath, selectedCells } from './cells.ts';
import { defaultStyle, WORD } from './context.ts';
import { enterTable } from './move.ts';
import { whole } from './whole.ts';

export const nothing = (selection: TextSelection): TextEdit => ({ ops: [], selection });

// The paragraph a caret is in.
export function paragraphAt(document: WordDocument, { focus: { path, offset } }: TextSelection): ParagraphAt | undefined {
  return [...paragraphsIn(textOf(document, path), offset, offset)][0];
}

// ---- typing ----

export function typeText(document: WordDocument, selection: TextSelection, text: string): TextEdit {
  const cells = selectedCells(document, selection);
  if (cells?.several) {
    // Of several cells, the first is written in.
    const [first] = cellsIn(cells);
    if (!first) return nothing(selection);
    const path = contentPath({ table: cells.path, ...first });
    return whole(document, type(document, select(path, 0, textLength(textOf(document, path))), text));
  }
  return chain(document, selection, takePlaceholder, (document, selection) => whole(document, type(document, selection, text)));
}

// What a content control shows as long as nothing is in it goes as soon as something is.
export function takePlaceholder(document: WordDocument, selection: TextSelection): TextEdit {
  const { path, offset } = selection.focus, text = textOf(document, path);
  const pair = pairAround(text, offset, 'controlStart'), control = pair?.embed as ControlStart | undefined;
  if (!pair || !control?.placeholder) return nothing(selection);
  return {
    ops: [...edited(path, deletion(text, pair.start + 1, pair.end, true)), ...setProps<ControlStart>(document, [...path, pair.start], { placeholder: null })],
    selection: { ...caret(path, pair.start + 1), pending: { ...control.character, ...selection.pending } },
  };
}

export const insertLineBreak = (document: WordDocument, selection: TextSelection): TextEdit => typeText(document, selection, LINE_BREAK);
export const insertPageBreak = (document: WordDocument, selection: TextSelection): TextEdit => typeText(document, selection, PAGE_BREAK);
export const insertColumnBreak = (document: WordDocument, selection: TextSelection): TextEdit => typeText(document, selection, COLUMN_BREAK);

// Types over what is there, letter for letter, up to the paragraph's end.
export function overtype(document: WordDocument, selection: TextSelection, text: string): TextEdit {
  if (!isCaret(selection)) return typeText(document, selection, text);
  const { path, offset } = selection.focus, here = paragraphAt(document, selection), content = textOf(document, path), end = here ? paragraphEnd(content, here.index) : 0;
  let to = offset;
  for (const _ of text) {
    const step = stepFrom(content, to, 'letter', 1);
    if (!step || step.from >= end || embedAt(content, step.from)) break;
    to = step.to;
  }
  return typeText(document, { ...select(path, offset, to), ...(selection.pending && { pending: selection.pending }) }, text);
}

// ---- Enter ----

export function enter(document: WordDocument, selection: TextSelection): TextEdit {
  if (selectedCells(document, selection)?.several) return nothing(selection);
  const { path, offset } = selection.focus, here = paragraphAt(document, selection);
  if (!isCaret(selection) || !here) return whole(document, splitParagraph(document, selection));
  const { props, content } = here.paragraph, list = listOf(document, props);
  // An empty item goes up a level, and out of the list in the end.
  if (list && !content.length) return reformat(path, here, list.level > 0 ? { list: { id: props.list?.id ?? '', level: list.level - 1 } } : unlisted(document, props), selection);
  // At the very beginning of a table with nothing before it, there is no other way to get something there.
  const cell = cellsAround(document, path)[0], table = cell?.table;
  if (table && cell.row === 0 && cell.cell === 0 && offset === 0 && table.at(-1) === 0) {
    const around = table.slice(0, -1);
    return { ops: edited(around, [{ at: 0, insert: [{ insert: '\n' }] }]), selection: caret(around, 0) };
  }
  const style = props.style ?? defaultStyle(document), next = style === undefined ? undefined : entryOf(document.styles, style)?.next;
  if (next === undefined || next === style || !entryOf(document.styles, next)) return splitParagraph(document, selection);
  return splitParagraph(document, selection, { props: next === defaultStyle(document) ? {} : { style: next } });
}

const reformat = (path: Path, { start, end }: ParagraphAt, paragraph: Patch<ParagraphProps>, selection: TextSelection): TextEdit =>
  ({ ops: edited(path, [{ at: start, retain: end - start, paragraph }]), selection });

// What takes a paragraph out of its list, also when that comes from its style. The style for list items goes with the list.
export function unlisted(document: WordDocument, props: ParagraphProps): Patch<ParagraphProps> {
  const { list: _, ...rest } = props;
  const isItem = props.style !== undefined && entryOf(document.styles, props.style)?.name.toLowerCase() === 'list paragraph';
  return { ...(isItem && { style: null }), list: listOf(document, rest) ? NO_LIST : null };
}

// ---- Backspace and Delete ----

export function deleteSelection(document: WordDocument, selection: TextSelection): TextEdit {
  const cells = selectedCells(document, selection);
  if (!cells?.several || selection.anchor.path.length < cells.path.length) return whole(document, deleteText(document, selection)); // text, or a table as a whole
  const ops = [...cellsIn(cells)].flatMap(({ row, cell }) => {
    const path = contentPath({ table: cells.path, row, cell }), text = textOf(document, path);
    return edited(path, deletion(text, 0, textLength(text)));
  });
  return whole(document, { ops, selection: caret(contentPath({ table: cells.path, ...[...cellsIn(cells)][0]! }), 0) });
}

export function backspace(document: WordDocument, selection: TextSelection, unit: Unit = 'letter'): TextEdit {
  if (!isCaret(selection)) return deleteSelection(document, selection);
  const { path, offset } = selection.focus, text = textOf(document, path), here = paragraphAt(document, selection);
  const step = stepFrom(text, offset, unit, -1);
  if (here && (!step || step.to <= here.start)) {
    // At its start, a paragraph first loses its number, then its indents.
    const { props } = here.paragraph;
    if (listOf(document, props)) {
      const { indentStart } = WORD.paragraph(document, path, here.paragraph);
      return reformat(path, here, { ...unlisted(document, props), indentFirst: null, indentStart: indentStart || null }, selection);
    }
    if (props.indentFirst || props.indentStart) return reformat(path, here, props.indentFirst ? { indentFirst: null } : { indentStart: null }, selection);
  }
  if (!step) return nothing(selection);
  const field = fieldEndingAt(text, step.from, step.to);
  if (field) return whole(document, deleteText(document, select(path, field.start, field.end + 1)));
  const edit = whole(document, backward(document, selection, unit));
  if (!edit.ops.length && isTableAt(text, step.from)) return intoTable(document, [...path, step.from], -1, selection);
  return edit;
}

export function deleteForward(document: WordDocument, selection: TextSelection, unit: Unit = 'letter'): TextEdit {
  if (!isCaret(selection)) return deleteSelection(document, selection);
  const { path, offset } = selection.focus, text = textOf(document, path), step = stepFrom(text, offset, unit, 1);
  if (!step) return nothing(selection);
  const field = fieldStartingAt(text, offset, step.from);
  if (field) return whole(document, deleteText(document, select(path, field.start, field.end + 1)));
  const edit = whole(document, forward(document, selection, unit));
  if (!edit.ops.length && isTableAt(text, step.to)) return intoTable(document, [...path, step.to], 1, selection);
  return edit;
}

const isTableAt = (text: RichText, offset: number): boolean => offset < textLength(text) && embedAt(text, offset)?.type === 'table';
const intoTable = (document: WordDocument, path: Path, direction: -1 | 1, selection: TextSelection): TextEdit => {
  const place = enterTable(document, path, direction);
  return place ? { ops: [], selection: { anchor: place, focus: place } } : nothing(selection);
};

// Fields whose result is text to edit like any other. The others are one thing: a page number, a date.
const EDITABLE = new Set(['HYPERLINK', 'TOC', 'TOA', 'INDEX', 'BIBLIOGRAPHY', 'FORMTEXT', 'INCLUDETEXT', 'QUOTE']);
const isWhole = ({ embed }: Pair): boolean => embed.type === 'fieldStart' && !EDITABLE.has(fieldName((embed as FieldStart).instruction));

// A field that ends between the letter before the caret and the caret, or begins between the caret and the next.
const fieldEndingAt = (text: RichText, letter: number, caret: number): Pair | undefined =>
  markersIn(text).pairs.find((pair) => pair.start <= letter && pair.end > letter && pair.end <= caret && isWhole(pair));
const fieldStartingAt = (text: RichText, caret: number, letter: number): Pair | undefined =>
  markersIn(text).pairs.find((pair) => pair.start >= caret && pair.start < letter && pair.end >= letter && isWhole(pair));

// ---- what may be edited ----

// Whether the text at a selection may be changed: not in a content control that is locked, or a protected document.
export function canEdit(document: WordDocument, selection: TextSelection): boolean {
  const { protection } = document.settings, { path, from, to } = rangeOf(document, selection), text = textOf(document, path);
  const { pairs } = markersIn(text);
  const around = (type: string): Pair[] => pairs.filter(({ start, end, embed }) => embed.type === type && start < to + (from === to ? 1 : 0) && end >= from);
  if (around('controlStart').some(({ embed }) => ['content', 'both'].includes((embed as ControlStart).lock ?? ''))) return false;
  if (!protection?.enforced || protection.type === 'trackedChanges') return true;
  if (protection.type === 'forms') return around('controlStart').length > 0 || around('fieldStart').some(({ embed }) => (embed as FieldStart).form !== undefined);
  return pairs.some(({ start, end, embed }) => embed.type === 'permissionStart' && start < from && end >= to);
}
