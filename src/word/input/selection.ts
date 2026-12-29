// What is selected in a Word document: text, or drawings. Beside drawings there is no caret, and the text commands have nothing to work
// on but what is written in them.
import { chain, get, type Edit, type Path, type TextPosition } from '../../core/document/op.ts';
import { drawingAt, type DrawingSelection } from '../../core/drawing/edit/places.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import type { Editing } from '../../core/edit/editing.ts';
import { caret, select, textOf, type TextSelection } from '../../core/text/edit/index.ts';
import type { Command } from '../../core/text/edit/input/index.ts';
import { isRichText, textLength } from '../../core/text/text.ts';
import { boxOf, cellsAround, contentPath, type CellPlace } from '../edit/cells.ts';
import { edge } from '../edit/move.ts';
import { gridCells } from '../layout/grid.ts';
import type { Table, WordDocument } from '../model.ts';

export type WordSelection = TextSelection | DrawingSelection;

export const isDrawn = (selection: WordSelection): selection is DrawingSelection => 'drawings' in selection;

// Where the text goes on when drawings are no longer selected: before the first of them. With a `length` of 1 the drawing itself, as
// the text that it is in has it.
export function textAt(selection: WordSelection, length: 0 | 1 = 0): TextSelection {
  if (!isDrawn(selection)) return selection;
  const path = selection.drawings[0]?.path ?? [], object = path.slice(0, path.lastIndexOf('drawing')), at = object.at(-1);
  return typeof at === 'number' ? select(object.slice(0, -1), at, at + length) : caret(['body'], 0);
}

// The chart that somebody writes in, in a title or a label. It is selected too, with that part of it.
export function chartAround({ focus: { path } }: TextSelection): DrawingSelection | undefined {
  const at = path.lastIndexOf('chart');
  return at < 0 ? undefined : { drawings: [{ path: path.slice(0, at) }] };
}

// To be called after each change: when somebody else has deleted the drawings that are selected, or what the caret was in, it is
// where that was. And in a cell that has been merged with others it goes to where these are seen.
export function keepsPlace(editor: Editing<WordDocument, WordSelection>): () => void {
  let place: unknown, inside: readonly [row: number, cell: number] | undefined;
  return () => {
    const { document, selection } = editor;
    if (selection && isDrawn(selection)) [place, inside] = [editor.keep(textAt(selection)), undefined];
    else if (selection) {
      const { path } = selection.focus, [cell] = cellsAround(document, path), object = objectAround(document, path), shown = cell && uncovered(document, cell);
      [place, inside] = [object && editor.keep(caret(object.path, object.offset)), cell && [cell.row, cell.cell]];
      if (shown) editor.selection = shown;
    } else if (place !== undefined) {
      const now = textAt(editor.restore(place) ?? caret(['body'], 0)), { path, offset } = now.focus, at = [...path, offset];
      const table = inside && offset < textLength(textOf(document, path)) ? get(document, at) as Table : undefined;
      if (!inside || table?.type !== 'table') editor.selection = now;
      else {
        const row = Math.min(inside[0], table.rows.length - 1), cell = { table: at, row, cell: Math.min(inside[1], table.rows[row]!.cells.length - 1) };
        editor.selection = uncovered(document, cell) ?? endOf(document, cell);
      }
    } else editor.selection = caret(['body'], 0);
  };
}

// The object that a text is in.
function objectAround(document: WordDocument, path: Path): TextPosition | undefined {
  for (let depth = path.length - 1; depth > 0; depth--) if (isRichText(get(document, path.slice(0, depth)))) return { path: path.slice(0, depth), offset: path[depth] as number };
  return undefined;
}

function endOf(document: WordDocument, cell: CellPlace): TextSelection {
  const { path, offset } = edge(document, contentPath(cell), -1);
  return caret(path, offset);
}

// The end of the cell that covers one.
function uncovered(document: WordDocument, { table: path, row, cell }: CellPlace): TextSelection | undefined {
  const table = get(document, path) as Table;
  if (table.rows[row]?.cells[cell]?.props.merge !== 'continue') return undefined;
  const grid = gridCells(table), { top, left } = boxOf(grid, row, cell);
  return top === row ? undefined : endOf(document, { table: path, row: top, cell: grid[top]!.findIndex(({ column }) => column === left) });
}

// The texts written in shapes, also in those of a group.
const textsOf = (drawing: Drawing | undefined, path: Path): Path[] => (drawing?.type === 'group' ? drawing.children.flatMap((child, i) => textsOf(child, [...path, 'children', i]))
  : drawing?.type === 'shape' && drawing.text ? [[...path, 'text']] : []);

// A command on text for a button: `input.run(onText((document, selection) => insertTable(document, selection, 2, 3)))`. While drawings
// are selected, or somebody writes in a chart, it does nothing, or, if it is one that only formats, it is done to all that is written in
// them, or to that: `onText(…, true)`.
export const onText = (command: Command<WordDocument, TextSelection>, formats = false): Command<WordDocument, WordSelection> => (document, selection) => {
  if (!formats && (isDrawn(selection) || chartAround(selection))) return undefined;
  if (!isDrawn(selection)) return command(document, selection);
  const texts = selection.drawings.flatMap(({ path }) => textsOf(drawingAt(document, path), path));
  // One without any text stands in a paragraph all the same, which can be centered.
  const all = texts.length ? texts.map((path) => select(path, 0, textLength(textOf(document, path)))) : [textAt(selection, 1)];
  const { ops } = chain<WordDocument, WordSelection>(document, selection, ...all.map((text) => (document: WordDocument): Edit<WordSelection> => ({ ops: command(document, text)?.ops ?? [], selection })));
  return { ops, selection };
};
