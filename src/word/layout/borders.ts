// Which lines a table has. Two cells that touch may each want another one between them, and Word has rules for which it
// is (ECMA-376 part 1, 17.4.66, as corrected in [MS-OI29500] 2.1.169): the one with more weight, then the one whose style
// comes first in a list, then the darker one.
import { resolveColor, type ColorContext } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import type { BorderLine } from '../../core/text/properties.ts';
import type { TableBorders } from '../model.ts';
import type { RowFormat, TableFormat } from './format.ts';
import { columnCount, gridCells, type GridCell } from './grid.ts';
import { isVisible, thicknessOf } from '../../core/text/strokes.ts';

type Lines = readonly (BorderLine | undefined)[];
// Those above a row, or below the last, by column, and those in it, before each column and after the last.
export interface TableLines {
  // `over`: the row that stands above it, which is not the one before if header rows are repeated. Without any (-1) only the row itself counts.
  readonly across: (row: number, over?: number) => Lines;
  readonly above: (row: number, over?: number) => number; // how much room those above a row take
  readonly down: (row: number) => Lines;
  readonly opening: (row: number) => Across; // instead of those above it if a page begins with the row,
  readonly closing: (row: number) => Across; // and what is below it if one ends there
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

// The cell at each place of a row, and the borders it has there. A merged cell is one cell, with the lower border of its last row.
interface Spot { readonly borders: TableBorders; readonly parted: TableBorders; readonly first: number; readonly last: number; readonly goesOn: boolean }
interface RowLines {
  readonly cells: readonly GridCell[] | undefined;
  readonly spots: readonly (Spot | undefined)[];
  readonly down: Lines;
  above?: RowLines | undefined;            // what `across` was found with
  across?: Across;
  opening?: Across;
  closing?: Across;
}
// The room is that of the thickest line that a cell asks for, also if another one wins (word-stops-table-borders.docx TB3d),
// and of the space below it that a file may ask for.
export interface Across { readonly lines: Lines; readonly room: number }

// By the row, so that after an edit only the lines of the edited one are looked for again. What is below the last goes by itself.
const inRows = new WeakMap<RowFormat, RowLines>(), below = new WeakMap<RowFormat, Across>();

export function tableLines(format: TableFormat, colors: ColorContext = {}): TableLines {
  const { rows } = format, cells = gridCells(format.table), count = columnCount(format.table, cells);
  const linesOf = (r: number): RowLines | undefined => {
    const row = rows[r];
    if (!row) return undefined;
    let lines = inRows.get(row);
    if (lines?.cells !== cells[r] || lines!.spots.length !== count) inRows.set(row, (lines = findRowLines(row, cells[r]!, count, colors)));
    return lines;
  };
  const between = (above: RowLines | undefined, under: RowLines | undefined): Across => {
    let room = 0;
    const lines = Array.from({ length: count }, (_, c) => {
      const one = above?.spots[c], other = under?.spots[c];
      if (one && other?.goesOn && above!.spots[other.first] === one) return undefined;
      room = Math.max(room, roomOf(one?.borders.bottom), roomOf(other?.borders.top));
      return strongerLine(one?.borders.bottom, other?.borders.top, colors);
    });
    return { lines, room };
  };
  const across = (r: number, over = r - 1): Across => {
    const above = linesOf(over), own = linesOf(r);
    if (over !== r - 1) return between(above, own);
    if (!own) {
      const last = rows[r - 1], known = last && below.get(last);
      if (known?.lines.length === count) return known;
      const found = between(above, undefined);
      if (last) below.set(last, found);
      return found;
    }
    if (!own.across || own.above !== above) [own.above, own.across] = [above, between(above, own)];
    return own.across;
  };
  const parted = ({ spots }: RowLines, side: 'top' | 'bottom'): Across => {
    const lines = spots.map((spot) => (spot && isVisible(spot.parted[side]) ? spot.parted[side] : undefined));
    return { lines, room: lines.reduce((most, line) => Math.max(most, roomOf(line)), 0) };
  };
  return {
    down: (r) => linesOf(r)!.down, across: (r, over) => across(r, over).lines, above: (r, over) => across(r, over).room,
    opening(r) { const own = linesOf(r)!; return own.opening ??= parted(own, 'top'); },
    closing(r) { const own = linesOf(r)!; return own.closing ??= parted(own, 'bottom'); },
  };
}
const roomOf = (line: BorderLine | undefined): number => (isVisible(line) ? thicknessOf(line) + (line.space ?? 0) : 0);

function findRowLines(row: RowFormat, cells: readonly GridCell[], count: number, colors: ColorContext): RowLines {
  const spots = new Array<Spot | undefined>(count).fill(undefined);
  for (const [c, { column, span, rows }] of cells.entries()) {
    const { props: { borders = {} }, parted = borders } = row.cells[c]!;
    spots.fill({ borders, parted, first: column, last: column + span - 1, goesOn: !rows }, column, column + span);
  }
  const down = Array.from({ length: count + 1 }, (_, c) => {
    const before = spots[c - 1], after = spots[c];
    return before && before === after ? undefined : strongerLine(before?.borders.end, after?.borders.start, colors);
  });
  return { cells, spots, down };
}
