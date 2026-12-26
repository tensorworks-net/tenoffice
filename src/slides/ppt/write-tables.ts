// A table as versions before 2007 know it: a group of rectangles, its cells, and of lines, their borders. The opposite of
// tables.ts.
import { toHex, type Color, type ColorContext } from '../../core/color.ts';
import type { Fill, Frame, Group, Line, Shape, TableFrame } from '../../core/drawing/model.ts';
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import { builtInTableStyle } from '../../core/drawing/paint/table-styles.ts';
import { cellLook, cellText, layoutTable, type CellLook } from '../../core/drawing/paint/table.ts';
import { artArray, withColor, type ArtProps } from '../../core/ole/art/index.ts';
import { bytes } from '../../core/ole/records.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { units } from './names.ts';

const TABLE = 1, RIGHT_TO_LEFT = 4;
export const tableProps = ({ table }: TableFrame): ArtProps =>
  ({ tableProperties: TABLE | (table.rtl ? RIGHT_TO_LEFT : 0), tableRowProperties: artArray(4, table.rows.map(({ height }) => bytes('i4', units(height)))) });

const SURE = 1.15;
const LOOSE = 1.02; // PowerPoint measured letters as they were on the screen, and had room where we lack a tenth of a point
type Border = NonNullable<CellLook['borders'][keyof CellLook['borders']]>;

// The value with the color that its part of the table's style gives it.
const plain = <T extends Fill | Line>({ value, environment }: { readonly value: T; readonly environment: { readonly colors?: ColorContext } }): T => {
  const { placeholder } = environment.colors ?? {}, color: Color | undefined = placeholder && { rgb: toHex(placeholder) };
  return withColor(value, color);
};

// `texts` is told what the style of the table says about the text of each cell.
export function tableGroup(frame: TableFrame, environment: DrawingEnvironment, texts: Map<Shape, CharacterProps>): Group {
  const { table, type: _, table: __, ...common } = frame, { x = 0, y = 0, height: given = 0 } = frame.frame ?? {}, { rows, columns } = table, layout = layoutTable(frame, environment);
  const isFar = layout.rows.at(-1)! >= given * SURE, loose = isFar ? layoutTable({ ...frame, table: { ...table, columns: columns.map((column) => ({ ...column, width: column.width * LOOSE })) } }, environment) : layout;
  const fits = loose.rows.at(-1)! < given * SURE; // or just not, which depends on how letters are measured
  const across = layout.columns.map((at) => x + at), down = (fits ? loose : layout).rows.map((at) => y + at), right = across.at(-1)!, bottom = down.at(-1)!;
  const inner = { x, y, width: right - x, height: bottom - y };
  // Rows grow with their text. How far is said by the frame, unless nobody has seen to that, for ours is a guess.
  const grown = given > rows.reduce((sum, { height }) => sum + height, 0) + 1 || fits;
  const box: Frame = { ...frame.frame, ...inner, height: grown ? given : inner.height }, atColumn = (column: number): number => (table.rtl ? x + right - across[column]! : across[column]!);
  const style = table.style === undefined ? table.ownStyle : environment.tableStyle?.(table.style) ?? builtInTableStyle(table.style), behind = table.fill ?? style?.background?.fill;
  const cells: Shape[] = [], lines: Shape[] = [], horizontal = new Map<string, Border>(), vertical = new Map<string, Border>();
  const put = (borders: Map<string, Border>, key: string, border: Border | undefined): void => {
    if (border && border.rank >= (borders.get(key)?.rank ?? -1)) borders.set(key, border);
  };
  const line = (x1: number, y1: number, x2: number, y2: number, border: Border, flipV = false): void => {
    const place: Frame = { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1), ...(flipV && { flipV }) };
    lines.push({ type: 'shape', id: `${frame.id}:line${lines.length}`, geometry: { preset: 'line' }, frame: place, line: plain(border) });
  };
  for (const [row, { cells: inRow }] of rows.entries()) {
    for (const [column, cell] of inRow.entries()) {
      if (cell.merged || column >= columns.length) continue;
      const lastRow = Math.min(rows.length, row + Math.max(1, cell.rowSpan ?? 1)), lastColumn = Math.min(columns.length, column + Math.max(1, cell.columnSpan ?? 1));
      const { fill, borders } = cellLook(table, row, column, environment), [from, to] = [atColumn(column), atColumn(lastColumn)].toSorted((a, b) => a - b) as [number, number];
      const shape: Shape = {
        type: 'shape', id: `${frame.id}:${row}:${column}`, geometry: { preset: 'rect' }, frame: { x: from, y: down[row]!, width: to - from, height: down[lastRow]! - down[row]! },
        fill: fill ? plain(fill) : behind ?? { type: 'none' }, line: { fill: { type: 'none' } }, text: cell.text, ...(cell.body && { body: cell.body }), ...(cell.listStyle && { listStyle: cell.listStyle }),
      };
      cells.push(shape);
      texts.set(shape, cellText(table, row, column, environment));
      for (let c = column; c < lastColumn; c++) [put(horizontal, `${row}:${c}`, borders.top), put(horizontal, `${lastRow}:${c}`, borders.bottom)];
      for (let r = row; r < lastRow; r++) [put(vertical, `${column}:${r}`, borders.left), put(vertical, `${lastColumn}:${r}`, borders.right)];
      if (borders.diagonalDown) line(from, down[row]!, to, down[lastRow]!, borders.diagonalDown);
      if (borders.diagonalUp) line(from, down[row]!, to, down[lastRow]!, borders.diagonalUp, true);
    }
  }
  // Neighbors that look the same are one line.
  const run = (borders: Map<string, Border>, edge: number, count: number, draw: (first: number, last: number, border: Border) => void): void => {
    for (let i = 0; i < count;) {
      const border = borders.get(`${edge}:${i}`), first = i;
      do i++; while (i < count && borders.get(`${edge}:${i}`)?.value === border?.value);
      if (border && border.value.fill?.type !== 'none') draw(first, i, border);
    }
  };
  for (let row = 0; row <= rows.length; row++) run(horizontal, row, columns.length, (first, last, border) => line(atColumn(first), down[row]!, atColumn(last), down[row]!, border));
  for (let column = 0; column <= columns.length; column++) run(vertical, column, rows.length, (first, last, border) => line(atColumn(column), down[first]!, atColumn(column), down[last]!, border));
  return { ...common, type: 'group', frame: box, inner, children: [...cells, ...lines] };
}
