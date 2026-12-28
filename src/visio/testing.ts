// For tests: drawings of a few cells, and what these come to.
import { blankDrawing } from './blank.ts';
import type { Cell, Cells, Section, VisioDocument, VisioShape } from './model.ts';
import { pageSheets, type SheetView } from './resolve/sheets.ts';

// 'Width*2' beside a number is what the cell goes by: { Height: [0, 'Width*2'] }.
type Given = Readonly<Record<string, number | string | readonly [value: number | string, formula: string]>>;
export const cellsOf = (given: Given): Cells => Object.fromEntries(Object.entries(given).map(([name, one]): [string, Cell] => [name, typeof one === 'object' ? { value: one[0], formula: one[1] } : { value: one }]));
export const rowsOf = (...rows: (readonly [type: string, cells: Given])[]): Section => ({ rows: Object.fromEntries(rows.map(([type, cells], i) => [String(i + 1), { type, cells: cellsOf(cells) }])) });

export const PLACED = { PinX: 2, PinY: 2, Width: 2, Height: 1, LocPinX: 1, LocPinY: 0.5, Angle: 0 } as const;
export const shapeOf = (id: string, cells: Given = PLACED, more: Partial<VisioShape> = {}): VisioShape => ({ id, type: 'shape', lineStyle: '3', fillStyle: '3', textStyle: '3', cells: cellsOf(cells), sections: {}, ...more });
export const drawingOf = (shapes: readonly VisioShape[], more: Partial<VisioDocument> = {}): VisioDocument => {
  const blank = blankDrawing();
  return { ...blank, pages: [{ ...blank.pages[0]!, shapes }], ...more };
};
export const viewIn = (drawing: VisioDocument, id: string, anew = false): SheetView => {
  const view = pageSheets(drawing, drawing.pages[0]!, anew).get(id);
  if (!view) throw new RangeError(`There is no shape ${id}`);
  return view;
};
