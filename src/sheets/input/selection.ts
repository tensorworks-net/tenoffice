// What is selected in a workbook: cells of a sheet, or drawings that lie on it.
import type { DrawingSelection } from '../../core/drawing/edit/places.ts';
import type { SheetSelection } from '../edit/selection.ts';

export type WorkbookSelection = SheetSelection | DrawingSelection;

export const isDrawn = (selection: WorkbookSelection): selection is DrawingSelection => 'drawings' in selection;

// Which sheet it is on.
export const sheetOf = (selection: WorkbookSelection): number => ((isDrawn(selection) ? selection.drawings[0]?.path : selection.path)?.[1] as number | undefined) ?? 0;
