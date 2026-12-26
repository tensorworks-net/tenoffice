// For tests: workbooks made of cells by their names, and what is in the scenes painted of them. A character is half as
// wide as its font is large, so in Calibri 11 one takes 5.5 points.
import { toHex } from '../../core/color.ts';
import { type GroupItem, IDENTITY, type Item, type Matrix, multiply, type PathData, type Rect, type Scene, transformPoint } from '../../core/paint/scene.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { OFFICE_THEME } from '../../core/drawing/office-theme.ts';
import { painters } from '../../core/drawing/paint/testing.ts';
import { internFormat } from '../format.ts';
import { GridBuilder } from '../grid.ts';
import type { Cell, CellFormat, CellValue, ColumnInfo, RowInfo, Sheet, Workbook } from '../model.ts';
import { columnIndex, parseCell } from '../refs.ts';
import type { SheetEnvironment } from './environment.ts';

type CellInput = CellValue | (Omit<Cell, 'format'> & { readonly format?: CellFormat });

export const COLUMN = 64 * (5.52 / 7);     // points that a column of the usual width has: 64 pixels, and a digit of 46 dots has 7

export interface SheetInput extends Partial<Omit<Sheet, 'grid'>> {
  readonly cells?: Readonly<Record<string, CellInput>>;
  readonly rows?: Readonly<Record<number, RowInfo>>;         // by number, from 1
  readonly columns?: Readonly<Record<string, ColumnInfo>>;   // by letters
}

const isCell = (input: CellInput): input is Exclude<CellInput, CellValue> => typeof input === 'object' && !('error' in input) && !('blocks' in input);

export function sheetOf({ cells = {}, rows = {}, columns = {}, ...rest }: SheetInput = {}, index = 0): Sheet {
  const builder = new GridBuilder();
  for (const [name, input] of Object.entries(cells)) {
    const { row, column } = parseCell(name)!, cell = isCell(input) ? input : { value: input };
    builder.cell(row, column, { ...cell, ...(cell.format && { format: internFormat(cell.format) }) });
  }
  for (const [number, info] of Object.entries(rows)) builder.rows(Number(number) - 1, 1, info);
  for (const [name, info] of Object.entries(columns)) builder.columns(columnIndex(name), 1, info);
  return { id: `sheet${index + 1}`, name: `Sheet${index + 1}`, ...rest, grid: builder.build() };
}

export const workbookOf = (sheets: SheetInput | readonly SheetInput[] = {}, rest: Partial<Omit<Workbook, 'sheets'>> = {}): Workbook => ({
  kind: 'sheets', properties: {}, media: {}, theme: OFFICE_THEME, names: [], calculation: {},
  styles: { Normal: { format: { font: { font: { latin: 'Calibri' }, size: 11 } } } },
  ...rest, sheets: [sheets].flat().map(sheetOf),
});

export const environment: SheetEnvironment = { fonts: fixedFonts(), ...painters };

// ---- looking at scenes ----

type Leaf = Exclude<Item, GroupItem> & { readonly matrix: Matrix; readonly clip?: Rect };

// What is painted, in order, without the groups around it. `clip` is that of the innermost group that has one.
export function leaves(scene: Scene, matrix: Matrix = IDENTITY, clip?: Rect): Leaf[] {
  return scene.flatMap((item): Leaf[] => {
    if (item.type !== 'group') return [{ ...item, matrix, ...(clip && { clip }) }];
    return leaves(item.items, item.transform ? multiply(matrix, item.transform) : matrix, item.clip ? boxOf(item.clip) : clip);
  });
}

const boxOf = (path: PathData): Rect => {
  const points = path.flatMap((command) => (command[0] === 'Z' ? [] : [[command.at(-2) as number, command.at(-1) as number] as const]));
  const xs = points.map(([x]) => x), ys = points.map(([, y]) => y), x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
};

export const textsIn = (scene: Scene): { readonly text: string; readonly x: number; readonly y: number; readonly clip?: Rect }[] =>
  leaves(scene).flatMap((item) => {
  if (item.type !== 'text') return [];
  const [x, y] = transformPoint(item.matrix, item.x, item.y);
  return [{ text: item.text, x: round(x), y: round(y), ...(item.clip && { clip: item.clip }) }];
});
export const wordsIn = (scene: Scene): string[] => textsIn(scene).map(({ text }) => text);
export const round = (value: number): number => Math.round(value * 100) / 100;

// Filled boxes by their color.
export const fillsIn = (scene: Scene): { readonly color: string; readonly box: Rect }[] => leaves(scene).flatMap((item) =>
  (item.type === 'path' && item.fill?.type === 'solid' ? [{ color: toHex(item.fill.color), box: boxOf(item.path) }] : []));
