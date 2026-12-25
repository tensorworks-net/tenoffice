// Tables: until 2007 a table was a group of rectangles, its cells, and lines, their borders, with a note that it is one
// (tableProperties, MS-ODRAW 2.3.4.36). The columns and rows are where the edges of the rectangles are.
import type { CellBorders, DrawingTable, DrawingTableCell, Frame, Group, Line, ListStyle, Shape, TextBody } from '../../core/drawing/model.ts';
import { isParagraph, richText, type RichText } from '../../core/text/text.ts';
import { mergeText } from './merge.ts';
import { overCharacter, overParagraph } from './text-style.ts';

const CLOSE = 0.6;                         // points: edges nearer than this are one
const NO_LINE: Line = { fill: { type: 'none' } };

function edges(values: readonly number[]): number[] {
  const result: number[] = [];
  for (const value of values.toSorted((a, b) => a - b)) if (!result.length || value - result.at(-1)! > CLOSE) result.push(value);
  return result;
}
const nearest = (list: readonly number[], value: number): number => list.reduce((best, edge, i) => (Math.abs(edge - value) < Math.abs(list[best]! - value) ? i : best), 0);

const NO_STYLE = '{2D5ABB26-0587-4C30-8999-92F81FD0307C}'; // 'No Style, No Grid'

// Text in cells always wraps, and rows grow with it.
const inCell = ({ wrap: _, fit: __, ...body }: TextBody = {}): { readonly body?: TextBody } => (Object.keys(body).length ? { body } : {});

const isLine = ({ geometry }: Shape): boolean => geometry !== undefined && 'preset' in geometry && geometry.preset === 'line';

export function readTable(group: Group, rtl: boolean): DrawingTable | undefined {
  const shapes = group.children.filter((child): child is Shape & { readonly frame: Frame } => child.type === 'shape' && child.frame !== undefined);
  const cells = shapes.filter((shape) => !isLine(shape)), lines = shapes.filter(isLine);
  const xs = edges(cells.flatMap(({ frame }) => [frame.x, frame.x + frame.width])), ys = edges(cells.flatMap(({ frame }) => [frame.y, frame.y + frame.height]));
  const [width, height] = [xs.length - 1, ys.length - 1];
  if (width < 1 || height < 1 || width * height > 100_000) return undefined;
  const grid: { -readonly [key in keyof DrawingTableCell]: DrawingTableCell[key] }[][] = Array.from({ length: height }, () => Array.from({ length: width }, () => ({ text: richText() })));
  for (const { frame, text, listStyle, body, fill } of cells) {
    const [left, right, top, bottom] = [nearest(xs, frame.x), nearest(xs, frame.x + frame.width), nearest(ys, frame.y), nearest(ys, frame.y + frame.height)];
    for (let row = top; row < bottom; row++) {
      for (let column = left; column < right; column++) {
        const [across, down] = [column > left, row > top];
        grid[row]![column] = across || down ? { text: richText(), merged: across && down ? 'both' : across ? 'across' : 'down' } : {
          text: text ? withStyle(text, listStyle) : richText(), ...inCell(body), ...(fill && { fill }),
          ...(right - left > 1 && { columnSpan: right - left }), ...(bottom - top > 1 && { rowSpan: bottom - top }),
        };
      }
    }
  }
  const border = (row: number, column: number, side: keyof CellBorders, line: Line): void => {
    const cell = grid[row]?.[column];
    if (cell) cell.borders = { ...cell.borders, [side]: line };
  };
  for (const { frame, line = NO_LINE } of lines) {
    const [left, right, top, bottom] = [nearest(xs, frame.x), nearest(xs, frame.x + frame.width), nearest(ys, frame.y), nearest(ys, frame.y + frame.height)];
    if (left === right) for (let row = top; row < bottom; row++) [border(row, left, 'left', line), border(row, left - 1, 'right', line)];
    else if (top === bottom) for (let column = left; column < right; column++) [border(top, column, 'top', line), border(top - 1, column, 'bottom', line)];
    else border(top, left, frame.flipH !== frame.flipV ? 'diagonalUp' : 'diagonalDown', line);
  }
  return {
    style: NO_STYLE, ...(rtl && { rtl }), columns: xs.slice(1).map((x, i) => ({ id: String(i + 1), width: round(x - xs[i]!) })),
    rows: grid.map((row, i) => ({ id: String(i + 1), height: round(ys[i + 1]! - ys[i]!), cells: row })),
  };
}
const round = (value: number): number => Math.round(value * 1000) / 1000;

// What the shape says for all of its text, put into its paragraphs, for cells have no such place.
function withStyle(text: RichText, style: ListStyle | undefined): RichText {
  if (!style) return text;
  return {
    blocks: text.blocks.map((block) => {
      const level = isParagraph(block) ? style.levels[block.props.level ?? 0] : undefined;
      if (!level || !isParagraph(block)) return block;
      const { paragraph = {}, character = {} } = level;
      return {
        ...block, props: overParagraph(paragraph, block.props), content: block.content.map((inline) => ({ ...inline, props: overCharacter(character, inline.props) })),
        ...((block.mark || level.character) && { mark: overCharacter(character, block.mark ?? {}) }),
      };
    }),
  };
}

// The table as DrawingML has it, with the text from the cells' shapes.
export function mergeTable(blotted: DrawingTable, written: DrawingTable | undefined): DrawingTable {
  if (!written || written.rows.length !== blotted.rows.length || written.columns.length !== blotted.columns.length) return written ?? blotted;
  return {
    ...blotted,
    rows: blotted.rows.map((row, i) => ({
      ...row, cells: row.cells.map((cell, j) => (cell.merged ? cell : textOf(cell, written.rows[i]!.cells[j]))),
    })),
  };
}
const textOf = (cell: DrawingTableCell, written: DrawingTableCell | undefined): DrawingTableCell => (written ? { ...cell, text: mergeText(cell.text, written.text) ?? written.text } : cell);
