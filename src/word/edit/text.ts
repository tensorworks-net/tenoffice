// Typing in a Word document: the common commands, and what Word does differently in lists, cells, fields and content controls.
import { chain, type Path } from '../../core/document/op.ts';
import { setProps } from '../../core/document/patch.ts';
import { entryOf } from '../../core/entries.ts';
import {
  caret, deleteBackward as backward, deleteForward as forward, deleteSelection as deleteText, deletion, edited, insertion, isCaret, markersIn, paragraphEnd, paragraphsIn, piecesIn, rangeOf,
  select, splitParagraph, stepFrom, textOf, typeText as type, type Pair, type ParagraphAt, type TextEdit, type TextSelection, type Unit,
} from '../../core/text/edit/index.ts';
import type { Patch } from '../../core/text/delta.ts';
import { NO_LIST, type ParagraphProps } from '../../core/text/properties.ts';
import { COLUMN_BREAK, embedAt, LINE_BREAK, PAGE_BREAK, textLength, type RichText } from '../../core/text/text.ts';
import { promptOf } from '../defaults.ts';
import { fieldName } from '../fields/instruction.ts';
import type { ControlStart, FieldStart, WordDocument } from '../model.ts';
import { listOf } from '../resolve/paragraph.ts';
import { cellsAround, cellsIn, contentPath, selectedCells } from './cells.ts';
import { builtInStyle, defaultStyle, WORD } from './context.ts';
import { controlsAt, toggleCheckbox, type ControlPlace } from './controls.ts';
import { fitting, tickedBy } from './filling.ts';
import { inPoints } from './indents.ts';
import { enterTable } from './move.ts';
import { deleteColumns, deleteRows } from './tables/rows.ts';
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
  selection = withPrompts(document, selection);
  const ticked = tickedBy(document, selection, text), held = heldBy(document, selection), said = held ? lineIn(held, text) : text;
  if (ticked) return ticked;
  if (held && said === undefined) return held.control.kind === 'checkbox' && text === ' ' ? toggleCheckbox(document, selection, held.path) : nothing(selection);
  return chain(document, selection, takePlaceholder, (document, selection) => whole(document, type(document, selection, fitting(document, selection, said!))));
}

// ---- content controls ----

const heldBy = (document: WordDocument, selection: TextSelection): ControlPlace | undefined => controlsAt(document, selection).at(-1);

// Whether nothing but letters go into it, all of them on a line, or on several if it says so.
export const isPlain = ({ control: { kind } }: ControlPlace): boolean => ['text', 'comboBox', 'date'].includes(kind);

// What becomes of a text that is typed into a content control. Undefined: it is not one for typing, but to choose from.
function lineIn(held: ControlPlace, text: string): string | undefined {
  if (['checkbox', 'dropdown', 'picture'].includes(held.control.kind)) return undefined;
  return isPlain(held) ? text.replace(/\r\n?|\n/g, held.control.multiline ? LINE_BREAK : ' ') : text;
}

// What a content control shows as long as nothing is in it goes as soon as something is.
export function takePlaceholder(document: WordDocument, selection: TextSelection): TextEdit {
  const held = heldBy(document, selection);
  if (!held?.control.placeholder) return nothing(selection);
  const { holder, from, to, control } = held;
  return {
    ops: [...edited(holder, deletion(textOf(document, holder), from, to, true)), ...setProps<ControlStart>(document, held.path, { placeholder: null })],
    selection: { ...caret(holder, from), pending: { ...control.character, ...selection.pending } },
  };
}

// Of what a control shows so, a part means nothing: with one that a selection begins or ends in, all of the control is meant.
function withPrompts(document: WordDocument, selection: TextSelection): TextSelection {
  if (isCaret(selection)) return selection;
  let { path, from, to } = rangeOf(document, selection);
  const isCut = ({ start, end, embed }: Pair): boolean => (embed as ControlStart).placeholder === true && (start < from && end >= from ? end < to : start >= from && start < to && end >= to);
  const cut = markersIn(textOf(document, path)).pairs.filter(isCut);
  if (!cut.length) return selection;
  for (const { start, end } of cut) [from, to] = [Math.min(from, start), Math.max(to, end + 1)];
  return { ...selection, ...select(path, from, to) };
}

// Once there is nothing left in it, it shows that again. Last in an edit, for `tracked` leaves it out: what is only marked as deleted is still there.
function prompted(document: WordDocument, selection: TextSelection, edit: TextEdit): TextEdit {
  const held = heldBy(document, selection);
  if (!held || held.control.placeholder || !(isPlain(held) || ['richText', 'dropdown'].includes(held.control.kind)) || !edit.ops.length) return edit;
  return chain(document, selection, () => edit, (document, selection) => {
    const now = heldBy(document, selection), left = now && [...piecesIn(textOf(document, now.holder), now.from, now.to)];
    if (!now || now.control.id !== held.control.id || left!.length > 1 || (left![0] && !left![0].mark)) return nothing(selection);
    const style = builtInStyle(document, 'PlaceholderText'), prompt = insertion(promptOf(now.control.kind), { style: style.id });
    return { ops: [...style.ops, ...setProps<ControlStart>(document, now.path, { placeholder: true }), ...edited(now.holder, [{ at: now.from, insert: [prompt] }])], selection: caret(now.holder, now.from) };
  });
}

// ---- breaks ----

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
  const { path, offset } = selection.focus, here = paragraphAt(document, selection), held = heldBy(document, selection);
  if (held && (isPlain(held) || lineIn(held, '') === undefined)) return held.control.multiline ? insertLineBreak(document, selection) : nothing(selection);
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
  if (!cells?.several || selection.anchor.path.length < cells.path.length) {
    return prompted(document, selection, whole(document, deleteText(document, withPrompts(document, selection)))); // text, or a table as a whole
  }
  const ops = [...cellsIn(cells)].flatMap(({ row, cell }) => {
    const path = contentPath({ table: cells.path, row, cell }), text = textOf(document, path);
    return edited(path, deletion(text, 0, textLength(text)));
  });
  return whole(document, { ops, selection: caret(contentPath({ table: cells.path, ...[...cellsIn(cells)][0]! }), 0) });
}

// Whole rows and columns go with what is in them, where `deleteSelection` empties their cells: what Backspace does, and cutting.
export function takeOut(document: WordDocument, selection: TextSelection): TextEdit {
  const cells = selectedCells(document, selection);
  if (!cells?.several || selection.anchor.path.length < cells.path.length) return deleteSelection(document, selection);
  const { grid, rect: { top, bottom } } = cells, rows = grid.slice(top, bottom).reduce((sum, row) => sum + row.length, 0);
  if ([...cellsIn(cells, true)].length === rows) return deleteRows(document, selection);
  return top === 0 && bottom === grid.length ? deleteColumns(document, selection) : deleteSelection(document, selection);
}

// The prompt in a control is not text to edit. As with a page number, a first key selects the whole of it and a second one deletes it.
function atPrompt(document: WordDocument, selection: TextSelection): TextEdit | undefined {
  const held = heldBy(document, selection);
  return held?.control.placeholder ? { ops: [], selection: select(held.holder, held.from - 1, held.to + 1) } : undefined;
}

export function backspace(document: WordDocument, selection: TextSelection, unit: Unit = 'letter'): TextEdit {
  const prompt = atPrompt(document, selection);
  if (prompt) return prompt;
  if (!isCaret(selection)) return takeOut(document, selection);
  const { path, offset } = selection.focus, text = textOf(document, path), here = paragraphAt(document, selection);
  const step = stepFrom(text, offset, unit, -1);
  if (here && (!step || step.to <= here.start)) {
    // At its start, a paragraph first loses its number, then its indents.
    const { props } = here.paragraph;
    if (listOf(document, props)) {
      const { indentStart } = WORD.paragraph(document, path, here.paragraph);
      return reformat(path, here, inPoints(document, path, here.paragraph, { ...unlisted(document, props), indentFirst: null, indentStart: indentStart || null }), selection);
    }
    const isFirst = props.indentFirst || props.indentFirstChars;
    if (isFirst || props.indentStart || props.indentStartChars) return reformat(path, here, inPoints(document, path, here.paragraph, isFirst ? { indentFirst: null } : { indentStart: null }), selection);
  }
  if (!step) return nothing(selection);
  const field = fieldEndingAt(text, step.from, step.to);
  if (field) return { ops: [], selection: select(path, field.start, field.end + 1) };
  const edit = prompted(document, selection, whole(document, backward(document, selection, unit)));
  if (!edit.ops.length && isTableAt(text, step.from)) return intoTable(document, [...path, step.from], -1, selection);
  return edit;
}

export function deleteForward(document: WordDocument, selection: TextSelection, unit: Unit = 'letter'): TextEdit {
  const prompt = atPrompt(document, selection);
  if (prompt) return prompt;
  if (!isCaret(selection)) return deleteSelection(document, selection);
  const { path, offset } = selection.focus, text = textOf(document, path), step = stepFrom(text, offset, unit, 1);
  if (!step) return nothing(selection);
  const field = fieldStartingAt(text, offset, step.from);
  if (field) return { ops: [], selection: select(path, field.start, field.end + 1) };
  const edit = prompted(document, selection, whole(document, forward(document, selection, unit)));
  if (!edit.ops.length && isTableAt(text, step.to)) return intoTable(document, [...path, step.to], 1, selection);
  return edit;
}

const isTableAt = (text: RichText, offset: number): boolean => offset < textLength(text) && embedAt(text, offset)?.type === 'table';
const intoTable = (document: WordDocument, path: Path, direction: -1 | 1, selection: TextSelection): TextEdit => {
  const place = enterTable(document, path, direction);
  return place ? { ops: [], selection: { anchor: place, focus: place } } : nothing(selection);
};

// Fields whose result is text to edit like any other. The others are one thing: a page number, a date. So that none goes by mistake, the
// key that would delete it selects it first.
const EDITABLE = new Set(['HYPERLINK', 'TOC', 'TOA', 'INDEX', 'BIBLIOGRAPHY', 'FORMTEXT', 'INCLUDETEXT', 'QUOTE']);
const isWhole = ({ embed }: Pair): boolean => embed.type === 'fieldStart' && !EDITABLE.has(fieldName((embed as FieldStart).instruction));

// A field that ends between the letter before the caret and the caret, or begins between the caret and the next.
const fieldEndingAt = (text: RichText, letter: number, caret: number): Pair | undefined =>
  markersIn(text).pairs.find((pair) => pair.start <= letter && pair.end > letter && pair.end <= caret && isWhole(pair));
const fieldStartingAt = (text: RichText, caret: number, letter: number): Pair | undefined =>
  markersIn(text).pairs.find((pair) => pair.start >= caret && pair.start < letter && pair.end >= letter && isWhole(pair));
