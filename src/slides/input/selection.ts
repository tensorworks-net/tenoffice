// What is selected in a presentation: text, drawings, or, in the overview, slides. A selection of text from one cell of a
// table to another is one of those cells and of all between them.
import { get, samePath, type Edit, type TextPosition } from '../../core/document/op.ts';
import { drawingAt, type DrawingSelection } from '../../core/drawing/edit/places.ts';
import { cellPath, selectCells, type CellSelection } from '../../core/drawing/edit/table.ts';
import { caret, paragraphEnd, type TextContext, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import type { Command } from '../../core/text/edit/input/index.ts';
import { isRichText } from '../../core/text/text.ts';
import { ownerOf, TEXT, textsOfDrawings, type SlideSelection } from '../edit/context.ts';
import { onTexts } from '../edit/text.ts';
import type { Presentation } from '../model.ts';

export type PresentationSelection = TextSelection | DrawingSelection | SlideSelection;
type PresentationCommand = Command<Presentation, PresentationSelection>;

export const isDrawn = (selection: PresentationSelection): selection is DrawingSelection => 'drawings' in selection;
export const isText = (selection: PresentationSelection): selection is TextSelection => 'focus' in selection;

// The selected drawings, or the one whose text is written in.
export function drawnIn(document: Presentation, selection: PresentationSelection | undefined): DrawingSelection {
  if (selection && isDrawn(selection)) return selection;
  const owner = selection && isText(selection) ? ownerOf(document, selection.focus.path) : undefined;
  return { drawings: owner ? [{ path: owner.path }] : [] };
}

// Whether cells are selected as a whole: more than one, as within one it is text.
export const areCells = ({ anchor, focus }: TextSelection): boolean => !samePath(anchor.path, focus.path);
// Those that are selected, or the one with the caret in it.
export function cellsOf(document: Presentation, { anchor, focus }: TextSelection): CellSelection | undefined {
  const [first, last] = [ownerOf(document, anchor.path), ownerOf(document, focus.path)];
  return first?.cell && last?.cell && samePath(first.path, last.path) ? { anchor: { path: anchor.path.slice(0, -1) }, focus: { path: focus.path.slice(0, -1) } } : undefined;
}
export function textOfCells({ anchor, focus }: CellSelection): TextSelection {
  return { anchor: { path: [...anchor.path, 'text'], offset: 0 }, focus: { path: [...focus.path, 'text'], offset: 0 } };
}

// ---- commands for buttons ----

// One on text: `input.run(onText((document, selection, context) => toggleText(document, selection, 'bold', context)))`. While
// drawings are selected it is done to all that is written in them. In a diagram the `context` is `inDiagrams`, of slides/layout/diagram.
export const onText = (command: (document: Presentation, selection: TextSelection, context: TextContext<Presentation>) => TextEdit | undefined, context = TEXT): PresentationCommand => (document, selection) => {
  if (isText(selection)) return command(document, selection, context);
  if (!isDrawn(selection)) return undefined;
  return { ops: onTexts(document, textsOfDrawings(document, selection), (text, all) => command(document, text, all) ?? { ops: [] }), selection };
};

// One on drawings, also while somebody writes in one, and goes on doing so: `onDrawn((document, selection) => setLook(…))`.
export const onDrawn = (command: (document: Presentation, selection: DrawingSelection) => Edit<DrawingSelection> | undefined): PresentationCommand => (document, selection) => {
  const drawn = drawnIn(document, selection), edit = drawn.drawings.length ? command(document, drawn) : undefined;
  const isSame = edit?.selection.drawings.length === 1 && drawn.drawings.length === 1 && samePath(edit.selection.drawings[0]!.path, drawn.drawings[0]!.path);
  return edit && { ops: edit.ops, selection: isText(selection) && isSame ? selection : edit.selection };
};

// One on cells: `onCells((document, cells) => insertRows(document, cells, 'below'))`. Of a table that is selected as a whole, all.
export const onCells = (command: (document: Presentation, selection: CellSelection) => Edit<CellSelection> | undefined): PresentationCommand => (document, selection) => {
  const [only, ...more] = isDrawn(selection) ? selection.drawings : [], table = only && !more.length ? drawingAt(document, only.path) : undefined;
  const cells = isText(selection) ? cellsOf(document, selection)
    : table?.type === 'table' ? selectCells(only!.path, { top: 0, left: 0, bottom: table.table.rows.length - 1, right: table.table.columns.length - 1 }) : undefined;
  const edit = cells && command(document, cells);
  return edit && { ops: edit.ops, selection: edit.selection === cells || !isText(selection) ? selection : textOfCells(edit.selection) };
};

// ---- from cell to cell, and from point to point ----

// In a diagram the text after the one that somebody writes in, at its beginning, or the one before, at its end. Undefined: there is none.
export function pointBeside(document: Presentation, { focus: { path } }: TextSelection, by: 1 | -1): TextPosition | undefined {
  if (path.at(-4) !== 'content' || path.at(-3) !== 'points') return undefined;
  const beside = [...path.slice(0, -2), (path.at(-2) as number) + by, 'text'], text = (path.at(-2) as number) + by < 0 ? undefined : get(document, beside);
  return isRichText(text) ? { path: beside, offset: by > 0 ? 0 : paragraphEnd(text, text.blocks.length - 1) } : undefined;
}

// The cell after the one with the caret in it, row by row, or the one before. Undefined: there is none.
export function cellBeside(document: Presentation, { focus }: TextSelection, direction: 1 | -1 | 'left' | 'right'): TextSelection | undefined {
  const owner = ownerOf(document, focus.path);
  if (owner?.drawing.type !== 'table' || !owner.cell) return undefined;
  const { rows, columns, rtl } = owner.drawing.table, width = columns.length;
  // Tab follows the order in the file. Arrow keys follow the columns on the slide.
  const by = typeof direction === 'number' ? direction : (direction === 'right') !== !!rtl ? 1 : -1;
  for (let at = owner.cell.row * width + owner.cell.column + by; at >= 0 && at < rows.length * width; at += by) {
    const path = cellPath(owner.path, Math.floor(at / width), at % width);
    if (get(document, path) && !get(document, [...path, 'merged'])) return caret([...path, 'text'], 0);
  }
  return undefined;
}
