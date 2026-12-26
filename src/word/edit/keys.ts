// Keys that mean different things in different places.
import { get } from '../../core/document/op.ts';
import { anythingBefore, isCaret, paragraphEnd, paragraphsIn, select, textOf, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import type { Table, WordDocument } from '../model.ts';
import { listOf } from '../resolve/paragraph.ts';
import { cellsAround, contentPath, rangesOf } from './cells.ts';
import { WORD } from './context.ts';
import { formatParagraphs, tabStep } from './format.ts';
import { indentList } from './lists.ts';
import { edge, places } from './move.ts';
import { insertRows } from './tables/rows.ts';
import { nothing, paragraphAt, typeText } from './text.ts';
import { isForm, nextPlace } from './filling.ts';

// Tab, and Shift+Tab. In a form that is filled in, to the next place of it; in a table to the next cell, with a new row after the last one; at the start of a list item and with several
// paragraphs selected in or out; at the start of a paragraph its first line; elsewhere a tab.
export function tab(document: WordDocument, selection: TextSelection, back = false): TextEdit {
  if (isForm(document)) return { ops: [], selection: nextPlace(document, selection, back ? -1 : 1) ?? selection };
  const cell = cellsAround(document, selection.focus.path)[0];
  if (cell) {
    const all = places(get(document, cell.table) as Table, cell.table), next = all[all.findIndex(({ row, cell: c }) => row === cell.row && c === cell.cell) + (back ? -1 : 1)];
    if (next) {
      const path = contentPath(next);
      return { ops: [], selection: select(path, 0, edge(document, path, -1).offset) };
    }
    return back ? nothing(selection) : insertRows(document, selection, 'below', 1);
  }
  const at = paragraphAt(document, selection), start = at && !anythingBefore(at.paragraph, selection.focus.offset - at.start);
  if (!isCaret(selection) && coversWhole(document, selection)) return indentList(document, selection, back ? -1 : 1);
  if (!at || !isCaret(selection) || !start) return back ? nothing(selection) : typeText(document, selection, '\t');
  if (listOf(document, at.paragraph.props)) return indentList(document, selection, back ? -1 : 1);
  const { indentFirst = 0 } = WORD.paragraph(document, selection.focus.path, at.paragraph);
  if (!at.paragraph.content.length) return back ? nothing(selection) : typeText(document, selection, '\t');
  if (!back && indentFirst > 0) return indentList(document, selection, 1);
  if (back && indentFirst <= 0) return indentList(document, selection, -1);
  return formatParagraphs(document, selection, { indentFirst: back ? null : tabStep(document) });
}

// Whether the selection has all of a paragraph.
function coversWhole(document: WordDocument, selection: TextSelection): boolean {
  return rangesOf(document, selection).some(({ path, from, to }) => {
    const text = textOf(document, path);
    return [...paragraphsIn(text, from, to)].some(({ start, index }) => from <= start && to >= paragraphEnd(text, index) && paragraphEnd(text, index) > start);
  });
}
