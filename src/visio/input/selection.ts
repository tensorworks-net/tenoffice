// What is selected in a drawing: shapes, none of them included, or text in one of them. Commands for buttons are made to
// work on either by `onShapes` and `onText`.
import type { Edit, Path } from '../../core/document/op.ts';
import type { TextEdit, TextSelection } from '../../core/text/edit/index.ts';
import { isLocked, selectShapes, viewAt, type ShapeSelection } from '../edit/context.ts';
import type { VisioDocument } from '../model.ts';

export type ChartSelection = ShapeSelection | TextSelection;
export type ChartEdit = Edit<ChartSelection>;
export type ChartCommand = (drawing: VisioDocument, selection: ChartSelection) => ChartEdit | undefined;

export const NOTHING: ShapeSelection = { shapes: [] };
export const isText = (selection: ChartSelection): selection is TextSelection => 'focus' in selection;
export const isShapes = (selection: ChartSelection): selection is ShapeSelection => 'shapes' in selection;

// The shapes that are selected, or the one that somebody writes in.
export const shapesIn = (selection: ChartSelection | undefined): ShapeSelection => (!selection ? NOTHING : isText(selection) ? selectShapes(ownerOf(selection.focus.path)) : selection);
export const ownerOf = (text: Path): Path => (text.at(-1) === 'text' ? text.slice(0, -1) : text);

// A collaborator can lock a layer while a caret is still in its shape.
export function canWriteText(drawing: VisioDocument, selection: TextSelection): boolean {
  const view = viewAt(drawing, ownerOf(selection.focus.path));
  return !!view?.shape && !isLocked(view, 'TextEdit');
}

// Who writes goes on writing, whatever happens to the shape.
export const onShapes = (command: (drawing: VisioDocument, selection: ShapeSelection) => Edit<ShapeSelection> | undefined): ChartCommand => (drawing, selection) => {
  const edit = command(drawing, shapesIn(selection));
  return edit && (isText(selection) ? { ops: edit.ops, selection: { ...selection } } : edit);
};
export const onText = (command: (drawing: VisioDocument, selection: TextSelection) => TextEdit | undefined): ChartCommand => (drawing, selection) => (isText(selection) && canWriteText(drawing, selection) ? command(drawing, selection) : undefined);
