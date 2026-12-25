import type { CellFont } from '../model.ts';

// The points that a step of the indentation is: 10 for LibreOffice. In files that were Excel's it has made them three
// spaces of the usual font.
export function indentStep({ font, size = 10 }: CellFont = {}, points?: number): number {
  const isExcels = /^(Calibri|Carlito|Aptos)/.test(font?.latin ?? '');
  return isExcels ? (7.5 * size) / 11 : points !== undefined && Math.abs(points / 10 - Math.round(points / 10)) > 0.02 ? 0.834 * size : 10;
}
