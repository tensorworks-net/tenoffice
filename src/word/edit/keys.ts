// Keys that mean different things in different places.
import { get } from '../../core/document/op.ts';
import { anythingBefore, isCaret, paragraphsIn, select, textOf, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import { textLength } from '../../core/text/text.ts';
import type { Table, WordDocument } from '../model.ts';
import { listOf } from '../resolve/paragraph.ts';
import { cellsAround, contentPath, rangesOf } from './cells.ts';
import { WORD } from './context.ts';
import { formatParagraphs } from './format.ts';
import { indentList } from './lists.ts';
import { places } from './move.ts';
import { insertRows } from './tables/rows.ts';
import { nothing, paragraphAt, typeText } from './text.ts';

// Tab, and Shift+Tab. In a table to the next cell, with a new row after the last one; at the start of a list item and with several
// paragraphs selected in or out; at the start of a paragraph its first line; elsewhere a tab.
export function tab(document: WordDocument, selection: TextSelection, back = false): TextEdit {
  const cell = cellsAround(document, selection.focus.path)[0];
  if (cell) {
    const all = places(get(document, cell.table) as Table, cell.table), next = all[all.findIndex(({ row, cell: c }) => row === cell.row && c === cell.cell) + (back ? -1 : 1)];
    if (next) {
      const path = contentPath(next);
      return { ops: [], selection: select(path, 0, textLength(textOf(document, path)) - 1) };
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
  return formatParagraphs(document, selection, { indentFirst: back ? null : 36 });
}

// Whether the selection has all of a paragraph.
function coversWhole(document: WordDocument, selection: TextSelection): boolean {
  return rangesOf(document, selection).some(({ path, from, to }) => [...paragraphsIn(textOf(document, path), from, to)].some(({ start, end }) => from <= start && to >= end - 1 && end - 1 > start));
}
