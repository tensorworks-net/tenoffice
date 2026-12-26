// A workbook is plain data but for its grids, which keep a million cells in little room. This is all of it as plain data, to be
// stored or sent, and back.
import { gridFrom, type GridLists } from '../grid.ts';
import type { Sheet, Workbook } from '../model.ts';

type PlainWorkbook = Omit<Workbook, 'sheets'> & { readonly sheets: readonly (Omit<Sheet, 'grid'> & { readonly grid: GridLists })[] };

export const toPlain = (workbook: Workbook): PlainWorkbook =>
  ({ ...workbook, sheets: workbook.sheets.map((sheet) => ({ ...sheet, grid: sheet.grid.lists })) });

// Of what `toPlain` made, and nothing else.
export function fromPlain(plain: unknown): Workbook {
  const { sheets, ...rest } = plain as PlainWorkbook;
  return { ...rest, sheets: sheets.map((sheet) => ({ ...sheet, grid: gridFrom(sheet.grid) })) };
}
