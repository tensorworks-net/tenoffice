// Draws the shading and the borders of tables. The text in the cells is drawn like any other, between the two.
import { resolveColor, type ColorContext } from '../../core/color.ts';
import { rectPath, solid, type Item, type Scene } from '../../core/paint/scene.ts';
import type { BorderLine } from '../../core/text/properties.ts';
import { tableLines } from './borders.ts';
import { isVisible, strokeSide, thicknessOf } from '../../core/text/strokes.ts';
import type { TableFragment } from './types.ts';

const colorOf = (line: BorderLine, colors: ColorContext) => resolveColor(line.color ?? { auto: true }, colors);
const same = (a: BorderLine | undefined, b: BorderLine | undefined): boolean => a === b
  || (a !== undefined && b !== undefined && a.style === b.style && a.width === b.width && a.color === b.color);

export function paintShading({ format, rows }: TableFragment): Scene {
  return rows.flatMap((row) => row.cells.flatMap(({ row: r, cell, x, y, width, height }): Item[] => {
    const { shading } = format.rows[r]!.cells[cell]!;
    return shading ? [{ type: 'path', path: rectPath({ x, y, width, height }), fill: shading }] : [];
  }));
}

export function paintBorders(table: TableFragment, colors: ColorContext): Scene {
  const spaced = table.rows.some(({ row }) => (table.format.rows[row]!.props.cellSpacing ?? table.format.props.cellSpacing ?? 0) > 0);
  return [...(spaced ? separateBorders(table, colors) : sharedBorders(table, colors)), ...diagonals(table, colors)];
}

function sharedBorders({ format, grid: { edges }, rows, width, partedAbove, partedBelow }: TableFragment, colors: ColorContext): Scene {
  const { across, above, down, opening, closing } = tableLines(format, colors), items: Item[] = [];
  const x = (column: number): number => (format.props.rtl ? width - edges[column]! : edges[column]!);

  const horizontal = (lines: readonly (BorderLine | undefined)[], y: number, beside: readonly (BorderLine | undefined)[]): void => {
    for (let c = 0; c < lines.length; ) {
      const line = lines[c], from = c;
      while (c < lines.length && same(lines[c], line)) c++;
      if (!isVisible(line)) continue;
      const left = Math.min(x(from), x(c)), right = Math.max(x(from), x(c)); // it reaches over the lines it ends at
      const before = thicknessOf(beside[format.props.rtl ? c : from]) / 2, after = thicknessOf(beside[format.props.rtl ? from : c]) / 2;
      items.push(...strokeSide(line, colorOf(line, colors), left - before, y, right - left + before + after, 'down'));
    }
  };
  for (const [i, { row, y, height }] of rows.entries()) {
    if (!height) continue;
    horizontal(!i && partedAbove ? opening(row).lines : across(row, rows[i - 1]?.repeated ? rows[i - 1]!.row : undefined), y, down(row));
    if (i < rows.length - 1) continue;
    const isEnd = row === format.rows.length - 1;
    horizontal(partedBelow ? closing(row).lines : across(row + 1), y + height - (!isEnd ? 0 : partedBelow ? closing(row).room : above(row + 1)), down(row));
  }
  // Upright lines are centered on the edges of the columns, and drawn in one through as many rows as have the same.
  for (let c = 0; c < edges.length; c++) {
    for (let i = 0; i < rows.length; ) {
      const line = down(rows[i]!.row)[c], { y } = rows[i]!;
      let bottom = y;
      for (; i < rows.length && same(down(rows[i]!.row)[c], line); i++) bottom = rows[i]!.y + rows[i]!.height;
      if (isVisible(line) && bottom > y) items.push(...strokeSide(line, colorOf(line, colors), x(c) - thicknessOf(line) / 2, y,
        bottom - y, 'right'));
    }
  }
  return items;
}

// With space between them, every cell has borders of its own, and the table one around it all.
function separateBorders({ format, rows, width, height }: TableFragment, colors: ColorContext): Scene {
  const box = (x: number, y: number, w: number, h: number, sides: { readonly top?: BorderLine | undefined;
    readonly bottom?: BorderLine | undefined; readonly left?: BorderLine | undefined; readonly right?: BorderLine
    | undefined }): Item[] => [
    ...(isVisible(sides.top) ? strokeSide(sides.top, colorOf(sides.top, colors), x, y, w, 'down') : []),
    ...(isVisible(sides.bottom) ? strokeSide(sides.bottom, colorOf(sides.bottom, colors), x, y + h, w, 'up') : []),
    ...(isVisible(sides.left) ? strokeSide(sides.left, colorOf(sides.left, colors), x, y, h, 'right') : []),
    ...(isVisible(sides.right) ? strokeSide(sides.right, colorOf(sides.right, colors), x + w, y, h, 'left') : []),
  ];
  const { rtl, borders = {} } = format.props;
  const sided = <T>(start: T, end: T) => (rtl ? { left: end, right: start } : { left: start, right: end });
  // The outer one stands on the edges of the table, as one that the cells share does.
  const outer = sided(borders.start, borders.end), [left, right] = [thicknessOf(outer.left) / 2, thicknessOf(outer.right) / 2];
  return [
    ...box(-left, 0, width + left + right, height, { top: borders.top, bottom: borders.bottom, ...outer }),
    ...rows.flatMap((row) => row.cells.flatMap(({ row: r, cell, x, y, width: w, height: h }) => {
      const own = format.rows[r]!.cells[cell]!.props.borders ?? {};
      return box(x, y, w, h, { top: own.top, bottom: own.bottom, ...sided(own.start, own.end) });
    })),
  ];
}

function diagonals({ format, rows }: TableFragment, colors: ColorContext): Scene {
  return rows.flatMap((row) => row.cells.flatMap(({ row: r, cell, x, y, width, height }): Item[] => {
    const { diagonalDown, diagonalUp } = format.rows[r]!.cells[cell]!.props.borders ?? {};
    return [
      ...(isVisible(diagonalDown) ? [diagonal(diagonalDown, colors, x, y, x + width, y + height)] : []),
      ...(isVisible(diagonalUp) ? [diagonal(diagonalUp, colors, x, y + height, x + width, y)] : []),
    ];
  }));
}
const diagonal = (line: BorderLine, colors: ColorContext, x1: number, y1: number, x2: number, y2: number): Item =>
  ({ type: 'path', path: [['M', x1, y1], ['L', x2, y2]], stroke: { paint: solid(colorOf(line, colors)), width: line.width } });
