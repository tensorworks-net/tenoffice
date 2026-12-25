// How wide the columns of a table are and how high its rows, as if there were no pages. This is remembered; `tables.ts` then
// puts the rows into the room there is.
import type { ContentWidth, ParagraphLayout } from '../../core/text/layout.ts';
import { tableLines, thickest } from './borders.ts';
import type { Context } from './context.ts';
import type { Flowed } from './flow.ts';
import type { CellFormat, Edges, PageFacts, RowFormat, Story, TableFormat } from './format.ts';
import { columnCount, columnEdges, gridCells, narrowedEdges, tableWidth, type GridCell, type TableGrid } from './grid.ts';
import { turnOf } from './turn.ts';
import type { StoryFragment } from './types.ts';

export interface MeasuredTable {
  readonly format: TableFormat;
  readonly grid: TableGrid;
  readonly x: number;                      // from the edge of the column
  readonly width: number;
  readonly rows: readonly number[];        // how high each is when nothing breaks it
  readonly edges: readonly number[];       // how thick the line above each row is, and below the last
  readonly headerRows: number;
}

// What is remembered of a row, so that after an edit only the edited one is measured again. Not of one that shows something of
// its page, nor of one with space between its cells, which is another in the first row and the last.
export interface MeasuredRow {
  widths?: readonly ContentWidth[];        // how narrow and how wide its cells can be
  broken?: { readonly columns: readonly number[]; readonly is: boolean }; // whether some word is, in columns with these edges
  needs?: RowNeeds;
}
interface RowNeeds {
  readonly columns: readonly number[];
  readonly cells: readonly GridCell[];
  readonly around: number;                 // the lines above and below it
  readonly height: number;
  readonly merged: readonly { readonly rows: number; readonly height: number }[]; // the cells that go on in the next rows
}

function memoryOf(context: Context, row: RowFormat): MeasuredRow {
  let known = context.memory.rows.get(row);
  if (!known) context.memory.rows.set(row, (known = {}));
  return known;
}
const isDynamic = ({ cells }: RowFormat): boolean => cells.some(({ story }) => story.dynamic());
export const sameEdges = (a: readonly number[], b: readonly number[]): boolean => a === b || (a.length === b.length && a.every((edge, i) => edge === b[i]));

// Stops after every row, for a large table takes long and this has to be done before its first row can be placed.
export function* measuring(context: Context, format: TableFormat, available: number, facts: PageFacts): Generator<void, MeasuredTable> {
  const cells = gridCells(format.table), { left, right } = overhang(context, format), room = available + left + right;
  let grid: TableGrid = { edges: columnEdges(format, room), cells };
  if (format.props.layout !== 'fixed' && (yield* wordsAreBroken(context, format, grid, facts))) {
    yield* measuringWidths(context, format, facts);
    grid = { edges: fittedEdges(context, format, room, facts), cells };
  }
  if (context.pageless && grid.edges.at(-1)! > room) {
    yield* measuringWidths(context, format, facts);
    const least = (row: number, cell: number): number => contentWidths(context, format.rows[row]!, facts)[cell]!.min;
    grid = { edges: narrowedEdges(grid, room, least), cells };
  }
  const width = grid.edges.at(-1)!, edges = yield* lineWidths(context, format);
  return { format, grid, x: tableLeft(context, format, available, width, left), width, edges,
    rows: yield* rowHeights(context, format, grid, edges, facts), headerRows: countHeaders(format) };
}

// Until Word 2010 it was the text in a table that lined up with the text around it, not the borders, which stand out by
// the margins of the cells. Not so in tables in cells.
function overhang({ tableTextLinesUp, pageless }: Context, { rows, nested }: TableFormat): Pick<Edges, 'left' | 'right'> {
  const cells = tableTextLinesUp && !nested && !pageless ? rows[0]?.cells : undefined;
  return { left: cells?.[0]?.margins.left ?? 0, right: cells?.at(-1)?.margins.right ?? 0 };
}

function tableLeft({ pageless }: Context, { props, rows }: TableFormat, available: number, width: number, overhang: number): number {
  const align = rows[0]?.props.align ?? props.align ?? 'start';
  if (pageless) return Math.max(0, Math.min(align === 'center' ? (available - width) / 2 : props.indent ?? 0, available - width));
  if (align === 'center') return (available - width) / 2;
  if ((align === 'end') !== (props.rtl === true)) return available - width - (props.rtl ? props.indent ?? 0 : 0);
  if (props.rtl) return 0;
  return (props.indent ?? 0) - overhang;
}

// If all rows are headers none is repeated, but they stay together all the same.
const countHeaders = ({ rows }: TableFormat): number => {
  const count = rows.findIndex((row) => !row.props.header);
  return count < 0 ? rows.length : count;
};

// ---- cells ----

export const cellWidth = (grid: TableGrid, { column, span }: GridCell): number =>
  grid.edges[Math.min(column + span, grid.edges.length - 1)]! - grid.edges[column]!;

// The space around a cell. Between two cells it is that of both, and at the edges of the table Word leaves as much.
function spaceAround({ rows, props }: TableFormat, { column, span, rows: covered }: GridCell, row: number, columns: number): Edges {
  const one = rows[row]!.props.cellSpacing ?? props.cellSpacing ?? 0, two = 2 * one;
  if (!one) return NO_SPACE;
  const start = column ? one : two, end = column + span < columns ? one : two;
  return { top: row ? one : two, bottom: row + covered < rows.length ? one : two,
    left: props.rtl ? end : start, right: props.rtl ? start : end };
}
const NO_SPACE: Edges = { top: 0, right: 0, bottom: 0, left: 0 };

export const spaceIn = (format: TableFormat, grid: TableGrid, row: number, cell: number): Edges =>
  spaceAround(format, grid.cells[row]![cell]!, row, grid.edges.length - 1);

export const sumOf = (heights: readonly number[]): number => heights.reduce((sum, height) => sum + height, 0);

// The width text has in a cell. Turned text runs along the height of the rows: `heights`, once they are known. It makes
// them no higher itself, unless there is no other text in a row.
export function textWidth(context: Context, format: TableFormat, grid: TableGrid, row: number, cell: number, facts: PageFacts,
  heights?: readonly number[]): number {
  const own = format.rows[row]!.cells[cell]!, { margins } = own, place = grid.cells[row]![cell]!;
  const space = spaceIn(format, grid, row, cell);
  if (!turnOf(own.props.direction)) {
    return Math.max(cellWidth(grid, place) - margins.left - margins.right - space.left - space.right, 1);
  }
  if (heights) return Math.max(sumOf(heights.slice(row, row + place.rows)) - margins.top - margins.bottom - space.top - space.bottom, 1);
  return storyWidth(context, own.story, facts).max + 0.1;
}

export const contentOf = (context: Context, format: TableFormat, grid: TableGrid, row: number, cell: number, facts: PageFacts,
  heights?: readonly number[]): Flowed =>
  context.cell(format.rows[row]!.cells[cell]!.story, textWidth(context, format, grid, row, cell, facts, heights), facts,
    format.rows[row]!.cells[cell]!.vertical, true);

// A height a row has "at least" leaves out the border above it, an exact one is all there is.
export const leastHeight = ({ height }: TableFormat['rows'][number]['props'], above: number): number =>
  (height ? height.points + above : 0);

// How thick the lines above each row are, and below the last.
function* lineWidths(context: Context, format: TableFormat): Generator<void, number[]> {
  const { across } = tableLines(format, context.source.formatter.sheet.colors), widths: number[] = [];
  for (let r = 0; r <= format.rows.length; r++) {
    widths.push(thickest(across(r)));
    yield;
  }
  return widths;
}

function* rowHeights(context: Context, format: TableFormat, grid: TableGrid, edges: readonly number[],
  facts: PageFacts): Generator<void, number[]> {
  const heights: number[] = [];
  let open: { readonly last: number; readonly first: number; readonly height: number }[] = []; // merged cells that go on
  for (const [r, { props }] of format.rows.entries()) {
    if (props.hidden) { heights.push(0); continue; }
    const last = r === format.rows.length - 1 ? edges[r + 1]! : 0, isExact = props.height?.rule === 'exactly';
    const { height, merged } = rowNeeds(context, format, grid, r, edges[r]! + last, facts);
    heights.push(isExact ? props.height.points : Math.max(height, leastHeight(props, edges[r]!)));
    if (merged.length) open.push(...merged.map((cell) => ({ first: r, last: r + cell.rows - 1, height: cell.height })));
    if (open.length) {
      // What a merged cell needs beyond its rows makes the last of them higher.
      for (const cell of isExact ? [] : open) {
        if (cell.last === r) heights[r]! += Math.max(0, cell.height - sumOf(heights.slice(cell.first, r + 1)));
      }
      open = open.filter((cell) => cell.last > r);
    }
    yield;
  }
  return heights;
}

// How high the cells of a row want it to be.
function rowNeeds(context: Context, format: TableFormat, grid: TableGrid, r: number, around: number, facts: PageFacts): RowNeeds {
  const row = format.rows[r]!, { props, cells } = row, places = grid.cells[r]!, memory = memoryOf(context, row), { needs } = memory;
  if (needs?.cells === places && needs.around === around && sameEdges(needs.columns, grid.edges)) return needs;
  const merged: { rows: number; height: number }[] = [], upright = cells.some((cell, c) => places[c]!.rows === 1 && !turnOf(cell.props.direction));
  let height = 0;
  for (const [c, cell] of cells.entries()) {
    const { rows } = places[c]!;
    if (!rows || (props.height?.rule === 'exactly' && rows === 1)
      || (turnOf(cell.props.direction) && (upright || props.height || rows > 1))) continue;
    const { top, bottom } = spaceIn(format, grid, r, c);
    const need = neededHeight(cell, contentOf(context, format, grid, r, c, facts).fragment) + top + bottom + around;
    if (rows > 1) merged.push({ rows, height: need });
    else height = Math.max(height, need);
  }
  const found: RowNeeds = { columns: grid.edges, cells: places, around, height, merged };
  if (!isDynamic(row) && !(props.cellSpacing ?? format.props.cellSpacing)) memory.needs = found;
  return found;
}

export function neededHeight(cell: CellFormat, content: StoryFragment): number {
  const { top, bottom } = cell.margins;
  return top + bottom + (turnOf(cell.props.direction) ? content.width : content.height);
}

// ---- fitting columns to content ----

const isWordSpace = (character: string | undefined): boolean => character === undefined || /[\s\u00ad\u200b\-–—/]/.test(character)
  || character > '\u2e7f';

// Whether some line ends in the middle of a word, for want of width.
function* wordsAreBroken(context: Context, format: TableFormat, grid: TableGrid, facts: PageFacts): Generator<void, boolean> {
  for (const [r, row] of format.rows.entries()) {
    const memory = memoryOf(context, row);
    let { broken } = memory;
    if (!broken || !sameEdges(broken.columns, grid.edges)) {
      const is = row.cells.some((cell, c) => grid.cells[r]![c]!.rows && !turnOf(cell.props.direction)
        && contentOf(context, format, grid, r, c, facts).fragment.blocks.some((block) =>
          block.type === 'paragraph' && breaksWord(block.layout)));
      broken = { columns: grid.edges, is };
      if (!isDynamic(row) && !(row.props.cellSpacing ?? format.props.cellSpacing)) memory.broken = broken;
    }
    if (broken.is) return true;
    yield;
  }
  return false;
}

function breaksWord({ lines }: ParagraphLayout): boolean {
  return lines.some((line, i) => {
    if (i === lines.length - 1 || line.ends) return false;
    const last = line.fragments.findLast((fragment) => fragment.end > fragment.start),
      next = lines[i + 1]!.fragments.find((fragment) => fragment.end > fragment.start);
    if (last?.kind !== 'text' || next?.kind !== 'text' || !last.text || !next.text) return false;
    return !isWordSpace(last.text.at(-1)) && !isWordSpace(next.text[0]);
  });
}

// How wide the content of the cells is, which is remembered.
function* measuringWidths(context: Context, { rows }: TableFormat, facts: PageFacts): Generator<void, void> {
  for (const row of rows) {
    contentWidths(context, row, facts);
    yield;
  }
}
function contentWidths(context: Context, row: RowFormat, facts: PageFacts): readonly ContentWidth[] {
  const memory = memoryOf(context, row);
  if (memory.widths) return memory.widths;
  const widths = row.cells.map((cell) => contentWidth(context, cell, facts));
  if (!isDynamic(row)) memory.widths = widths;
  return widths;
}

// The columns' edges as the content of the cells wants them.
function fittedEdges(context: Context, format: TableFormat, available: number, facts: PageFacts): readonly number[] {
  const cells = gridCells(format.table), columns = columnCount(format.table, cells);
  return columnEdges(format, available, (row, cell) => {
    const { min, max } = contentWidths(context, format.rows[row]!, facts)[cell]!;
    const { left, right } = spaceAround(format, cells[row]![cell]!, row, columns);
    return { min: min + left + right, max: max + left + right };
  });
}

function contentWidth(context: Context, cell: CellFormat, facts: PageFacts): ContentWidth {
  const { margins, props } = cell, around = margins.left + margins.right, { min, max } = storyWidth(context, cell.story, facts);
  if (turnOf(cell.props.direction)) { // the lines stand side by side
    const lines = context.cell(cell.story, max + 0.1, facts, cell.vertical, true).fragment.height + around;
    return { min: lines, max: lines };
  }
  return { min: (props.noWrap ? max : min) + around, max: max + around };
}

export function storyWidth(context: Context, story: Story, facts: PageFacts): ContentWidth {
  let min = 0, max = 0;
  for (let i = 0; i < story.text.blocks.length; i++) {
    const format = story.format(i);
    if (format.kind === 'paragraph') {
      const widths = context.paragraphWidths(format.text(facts, 0));
      min = Math.max(min, widths.min);
      max = Math.max(max, widths.max);
    } else if (format.kind === 'table') {
      const edges = fittedEdges(context, format, 0, facts);
      const own = Math.max(edges.at(-1)!, tableWidth(format, 0) ?? 0);
      min = Math.max(min, own);
      max = Math.max(max, own);
    }
  }
  return { min, max };
}
