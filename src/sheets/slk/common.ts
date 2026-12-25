// What reading and writing SYLK have in common.
import type { CellFormat } from '../model.ts';

export const TWIPS = 20;                   // to the point
export const USUAL_WIDTH = 8;              // digits that go into a column about which nothing is said
export const BESIDE = 0.7109375;           // of a digit: the room beside the text, which widths in the model include
// Colors are places in the palette, one further than files of Excel have them.
export const COLOR_BASE = 1, BLACK = 8;

export const ALIGN: Readonly<Record<string, NonNullable<CellFormat['align']>['horizontal']>> = {
  C: 'center', L: 'left', R: 'right', X: 'fill',
};
