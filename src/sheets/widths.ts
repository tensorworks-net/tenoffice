// Widths of columns: Excel's files count them in digits of the default font, with the room beside the text in it, and so does
// the model. Everyone else measures them. A digit of Calibri 11 is 7 pixels wide on the screen, which is what lengths are
// turned into here; `Workbook.columnUnit` says so, for them to come back as they were.
import { pixels } from '../core/units.ts';
import type { CellFont } from './model.ts';

export const COLUMN_UNIT = pixels(7);      // points
export const USUAL_COLUMN = 64 / 7;         // of columns, if a sheet does not say: 64 pixels

export const pointsOfWidth = (width: number): number => Math.round(width * COLUMN_UNIT * 100) / 100;
export const widthOfPoints = (points: number): number => Math.max(0, Math.round((points / COLUMN_UNIT) * 10_000) / 10_000);

// How high a row is that says nothing, in a sheet that says nothing, in points: by the font of the style Normal.
export const usualHeight = ({ size = 10 }: CellFont = {}): number =>
  (size === 10 ? 12.75 : size === 11 ? 15 : Math.round(size * 1.3 * 4) / 4);
