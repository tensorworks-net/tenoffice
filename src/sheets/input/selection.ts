// What is selected in a workbook: cells of a sheet, drawings that lie on it, or text in one of its shapes.
import type { DrawingSelection } from '../../core/drawing/edit/places.ts';
import type { TextSelection } from '../../core/text/edit/selection.ts';
import type { SheetSelection } from '../edit/selection.ts';

export type WorkbookSelection = SheetSelection | DrawingSelection | TextSelection;

export const isDrawn = (selection: WorkbookSelection): selection is DrawingSelection => 'drawings' in selection;
export const isText = (selection: WorkbookSelection): selection is TextSelection => 'focus' in selection;
export const areCells = (selection: WorkbookSelection): selection is SheetSelection => 'ranges' in selection;

// Which sheet it is on.
export const sheetOf = (selection: WorkbookSelection): number =>
  ((isDrawn(selection) ? selection.drawings[0]?.path : isText(selection) ? selection.focus.path : selection.path)?.[1] as number | undefined) ?? 0;
