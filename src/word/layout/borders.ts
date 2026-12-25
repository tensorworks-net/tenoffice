// Which lines a table has. Two cells that touch may each want another one between them, and Word has rules for which it
// is (ECMA-376 part 1, 17.4.66, as corrected in [MS-OI29500] 2.1.169): the one with more weight, then the one whose style
// comes first in a list, then the darker one.
import { resolveColor, type ColorContext } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import type { BorderLine } from '../../core/text/properties.ts';
import type { TableBorders } from '../model.ts';
import type { TableFormat } from './format.ts';
import { gridCells, type TableGrid } from './grid.ts';
import { isVisible, thicknessOf } from './strokes.ts';

export interface TableLines {
  readonly across: readonly (readonly (BorderLine | undefined)[])[]; // above each row and below the last, by column
  readonly down: readonly (readonly (BorderLine | undefined)[])[];   // in each row, before each column and after the last
}

const PRECEDENCE = [
  'single', 'thick', 'double', 'dotted', 'dashed', 'dotDash', 'dotDotDash', 'triple', 'thinThickSmallGap', 'thickThinSmallGap',
  'thinThickThinSmallGap',
  'thinThickMediumGap', 'thickThinMediumGap', 'thinThickThinMediumGap', 'thinThickLargeGap', 'thickThinLargeGap',
  'thinThickThinLargeGap', 'wave',
  'doubleWave', 'dashSmallGap', 'dashDotStroked', 'threeDEmboss', 'threeDEngrave', 'outset', 'inset',
];
const NUMBERS: Readonly<Record<string, number>> = Object.fromEntries(PRECEDENCE.map((style, i) => [style, i < 3 ? i + 1 : i + 3]));

const weight = ({ style, width }: BorderLine): number => (style === 'dotted' || style === 'dashed' ? 1
  : Math.round(width * 8) * (entryOf(NUMBERS, style) ?? 1));

function brightness(line: BorderLine, colors: ColorContext): readonly number[] {
  const [red, green, blue] = resolveColor(line.color ?? { auto: true }, colors);
  return [red + blue + 2 * green, blue + 2 * green, green];
}

function strongerLine(a: BorderLine | undefined, b: BorderLine | undefined, colors: ColorContext = {}): BorderLine | undefined {
  if (a?.style === 'nil' || b?.style === 'nil') return isVisible(a) ? a : isVisible(b) ? b : undefined;
  if (!isVisible(a)) return isVisible(b) ? b : undefined;
  if (!isVisible(b)) return a;
  const heavier = weight(b) - weight(a) || PRECEDENCE.indexOf(a.style) - PRECEDENCE.indexOf(b.style);
  if (heavier) return heavier > 0 ? b : a;
  const left = brightness(a, colors), right = brightness(b, colors), first = left.findIndex((value, i) => value !== right[i]);
  return first >= 0 && right[first]! < left[first]! ? b : a;
}

const remembered = new WeakMap<TableFormat, TableLines>();

export function tableLines(format: TableFormat, colors: ColorContext = {}): TableLines {
  let lines = remembered.get(format);
  if (!lines) remembered.set(format, (lines = findLines(format, gridCells(format.table), colors)));
  return lines;
}

function findLines({ rows }: TableFormat, cells: TableGrid['cells'], colors: ColorContext): TableLines {
  const count = cells.reduce((most, row) => Math.max(most, row.reduce((end, cell) => Math.max(end, cell.column + cell.span), 0)), 0);
  // The cell at each place, and the borders it has there. A merged cell is one cell, with the lower border of its last row.
  type Spot = { readonly borders: TableBorders; readonly first: number; readonly last: number; readonly owner: object };
  const spots: (Spot | undefined)[][] = [];
  for (const [r, row] of cells.entries()) {
    const line: (Spot | undefined)[] = new Array<Spot | undefined>(count).fill(undefined);
    for (const [c, cell] of row.entries()) {
      const owner = cell.rows ? cell : spots[r - 1]?.[cell.column]?.owner ?? cell;
      const spot = { borders: rows[r]!.cells[c]!.props.borders ?? {}, first: cell.column, last: cell.column + cell.span - 1, owner };
      line.fill(spot, cell.column, cell.column + cell.span);
    }
    spots.push(line);
  }
  const across = Array.from({ length: rows.length + 1 }, (_, r) => Array.from({ length: count }, (_, c) => {
    const above = spots[r - 1]?.[c], below = spots[r]?.[c];
    return above && above.owner === below?.owner ? undefined : strongerLine(above?.borders.bottom, below?.borders.top, colors);
  }));
  const down = rows.map((_, r) => Array.from({ length: count + 1 }, (_, c) => {
    const before = spots[r]![c - 1], after = spots[r]![c];
    return before && before === after ? undefined : strongerLine(before?.borders.end, after?.borders.start, colors);
  }));
  return { across, down };
}

// How thick the lines above each row are, and below the last.
export const rowEdgeWidths = (format: TableFormat, colors?: ColorContext): readonly number[] =>
  tableLines(format, colors).across.map((lines) => lines.reduce((most, line) => Math.max(most, thicknessOf(line)), 0));
