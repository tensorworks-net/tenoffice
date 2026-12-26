// How wide the columns of a table are and how high its rows, as if there were no pages. This is remembered; `tables.ts` then
// puts the rows into the room there is.
import type { ContentWidth, ParagraphLayout } from '../../core/text/layout.ts';
import { tableLines, thickest } from './borders.ts';
import type { Context } from './context.ts';
import type { Flowed } from './flow.ts';
import type { CellFormat, Edges, PageFacts, RowFormat, Story, TableFormat } from './format.ts';
import { columnCount, columnEdges, gridCells, narrowedEdges, plainEdges, tableWidth, type GridCell, type TableGrid } from './grid.ts';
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
  readonly dynamic: boolean;               // something in it depends on the page it is on
  // for the next version of the table:
  readonly needs: readonly RowNeeds[];
  readonly widths?: Widths;                // if they had to be known
  readonly brokenIn?: number | undefined;  // the first row with a word that is broken in columns as wide as the cells ask for
}
type Widths = readonly (readonly ContentWidth[])[]; // how narrow and how wide the cells can be, by row, then by cell

// What a row wants of its height.
interface RowNeeds {
  readonly columns: readonly number[];
  readonly cells: readonly GridCell[];
  readonly around: number;                 // the lines above and below it
  readonly height: number;
  readonly given: number;                  // what the document says
  readonly merged: readonly { readonly rows: number; readonly height: number }[]; // of the cells that go on in the next rows
  readonly dynamic: boolean;
}
// This is remembered by the row, for when rows come or go. Not of one that shows something of its page, nor of one with space
// between its cells, which is another in the first row and the last.
export interface MeasuredRow {
  widths?: readonly ContentWidth[];
  broken?: { readonly columns: readonly number[]; readonly is: boolean };
  needs?: RowNeeds;
}

function memoryOf(context: Context, row: RowFormat): MeasuredRow {
  let known = context.memory.rows.get(row);
  if (!known) context.memory.rows.set(row, (known = {}));
  return known;
}
const isDynamic = ({ cells }: RowFormat): boolean => cells.some(({ story }) => story.dynamic());
const standsAlone = (row: RowFormat, { props }: TableFormat): boolean => !(row.props.cellSpacing ?? props.cellSpacing) && !isDynamic(row);
export const sameEdges = (a: readonly number[], b: readonly number[]): boolean => a === b || (a.length === b.length && a.every((edge, i) => edge === b[i]));

// Stops after every row, for a large table takes long and this has to be done before its first row can be placed. After an
// edit in some rows it has only those to look at.
export function* measuring(context: Context, format: TableFormat, available: number, facts: PageFacts): Generator<void, MeasuredTable> {
  const cells = gridCells(format.table), { left, right } = overhang(context, format), room = available + left + right;
  const before = format.edited?.before.deref(), known = before && context.memory.tables.get(before);
  const old = known?.available === available && !known.measured.dynamic ? known.measured : undefined;
  let grid: TableGrid = { edges: plainEdges(format, room), cells }, widths: Widths | undefined;
  const brokenIn = format.props.layout === 'fixed' ? undefined : yield* wordBroken(context, format, grid, facts, old);
  if (brokenIn !== undefined) {
    widths = yield* contentWidths(context, format, facts, old);
    grid = { edges: fittedEdges(format, room, widths), cells };
  }
  if (context.pageless && grid.edges.at(-1)! > room) {
    widths ??= yield* contentWidths(context, format, facts, old);
    grid = { edges: narrowedEdges(grid, room, (row, cell) => widths![row]![cell]!.min), cells };
  }
  const width = grid.edges.at(-1)!, edges = old?.edges ?? (yield* lineWidths(context, format)), unchanged = old && sameEdges(old.grid.edges, grid.edges);
  if (unchanged) grid = old.grid;
  const needs = yield* byRow(format, unchanged ? old.needs : undefined, (r) => rowNeeds(context, format, grid, r, edges, facts));
  const others = unchanged ? format.edited!.rows : [...needs.keys()], isAsHigh = (r: number): boolean => needs[r]!.height === old!.needs[r]!.height
    && needs[r]!.given === old!.needs[r]!.given && !needs[r]!.merged.length && !old!.needs[r]!.merged.length;
  return { format, grid, x: tableLeft(context, format, available, width, left), width, edges,
    rows: unchanged && others.every(isAsHigh) ? old.rows : rowHeights(format, needs),
    headerRows: old?.headerRows ?? countHeaders(format), dynamic: others.some((r) => needs[r]!.dynamic), needs, ...(widths && { widths }), brokenIn };
}

// Something for each row, of which `old` has all but that of the edited ones.
function* byRow<T>({ rows, edited }: TableFormat, old: readonly T[] | undefined, make: (row: number) => T): Generator<void, readonly T[]> {
  const all = old && edited ? old.slice() : [];
  for (const r of old && edited ? edited.rows : rows.keys()) {
    all[r] = make(r);
    yield;
  }
  return all;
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

// What a row is given. A height it has "at least" leaves out the border above it, and an exact one is all there is; before
// Word 2013 the first also leaves out the margins of the cells, and the second the lower one (as in Word's own templates:
// TimeSheet_TP10173388.dotx, Invoice1_TP10072676.dotx, and Resume1_TP10072681.dotx, whose margins differ).
export function givenHeight(context: Context, { props: { height }, cells }: TableFormat['rows'][number], above: number): number {
  if (!height) return 0;
  const isExact = height.rule === 'exactly', margins = cells.map(({ margins: { top, bottom } }) => (isExact ? bottom : top + bottom));
  return height.points + (isExact ? 0 : above) + (context.rowsLeaveOutMargins ? Math.max(0, ...margins) : 0);
}

// How thick the lines above each row are, and below the last. For Word one that is thinner than half a point takes no height
// (732704.docx and 510523.docx, by their pictures).
function* lineWidths(context: Context, format: TableFormat): Generator<void, number[]> {
  const { across } = tableLines(format, context.source.formatter.sheet.colors), widths: number[] = [];
  const least = context.document.settings.textRules === 'writer' ? 0 : 0.5;
  for (let r = 0; r <= format.rows.length; r++) {
    const thick = thickest(across(r));
    widths.push(thick < least ? 0 : thick);
    yield;
  }
  return widths;
}

function rowHeights(format: TableFormat, needs: readonly RowNeeds[]): readonly number[] {
  const heights: number[] = [];
  let open: { readonly last: number; readonly first: number; readonly height: number }[] = []; // merged cells that go on
  for (const [r, { props }] of format.rows.entries()) {
    if (props.hidden) { heights.push(0); continue; }
    const { height, given, merged } = needs[r]!, isExact = props.height?.rule === 'exactly';
    heights.push(isExact ? given : Math.max(height, given));
    if (merged.length) open.push(...merged.map((cell) => ({ first: r, last: r + cell.rows - 1, height: cell.height })));
    if (!open.length) continue;
    // What a merged cell needs beyond its rows makes the last of them higher.
    for (const cell of isExact ? [] : open) {
      if (cell.last === r) heights[r]! += Math.max(0, cell.height - sumOf(heights.slice(cell.first, r + 1)));
    }
    open = open.filter((cell) => cell.last > r);
  }
  return heights;
}

function rowNeeds(context: Context, format: TableFormat, grid: TableGrid, r: number, edges: readonly number[], facts: PageFacts): RowNeeds {
  const row = format.rows[r]!, { props, cells } = row, places = grid.cells[r]!, memory = memoryOf(context, row), { needs } = memory;
  const around = edges[r]! + (r === format.rows.length - 1 ? edges[r + 1]! : 0);
  const given = givenHeight(context, row, edges[r]!);
  if (needs?.cells === places && needs.around === around && needs.given === given && sameEdges(needs.columns, grid.edges)) return needs;
  const merged: { rows: number; height: number }[] = [], upright = cells.some((cell, c) => places[c]!.rows === 1 && !turnOf(cell.props.direction));
  let height = 0;
  for (const [c, cell] of props.hidden ? [] : cells.entries()) {
    const { rows } = places[c]!;
    if (!rows || (props.height?.rule === 'exactly' && rows === 1)
      || (turnOf(cell.props.direction) && (upright || props.height || rows > 1))) continue;
    const { top, bottom } = spaceIn(format, grid, r, c);
    const need = neededHeight(cell, contentOf(context, format, grid, r, c, facts).fragment) + top + bottom + around;
    if (rows > 1) merged.push({ rows, height: need });
    else height = Math.max(height, need);
  }
  const found: RowNeeds = { columns: grid.edges, cells: places, around, height, given, merged, dynamic: isDynamic(row) };
  if (standsAlone(row, format)) memory.needs = found;
  return found;
}

export function neededHeight(cell: CellFormat, content: StoryFragment): number {
  const { top, bottom } = cell.margins;
  return top + bottom + (turnOf(cell.props.direction) ? content.width : content.height);
}

// ---- fitting columns to content ----

const isWordSpace = (character: string | undefined): boolean => character === undefined || /[\s\u00ad\u200b\-–—/]/.test(character)
  || character > '\u2e7f';

// The first row in which some line ends in the middle of a word, for want of width.
function* wordBroken(context: Context, format: TableFormat, grid: TableGrid, facts: PageFacts, old: MeasuredTable | undefined): Generator<void, number | undefined> {
  const { rows, edited } = format, isKnown = old && edited && (old.brokenIn === undefined || !edited.rows.includes(old.brokenIn));
  if (isKnown && old.brokenIn !== undefined) return old.brokenIn;
  for (const r of isKnown ? edited.rows : rows.keys()) {
    const row = rows[r]!, memory = memoryOf(context, row);
    let { broken } = memory;
    if (!broken || !sameEdges(broken.columns, grid.edges)) {
      const is = row.cells.some((cell, c) => grid.cells[r]![c]!.rows && !turnOf(cell.props.direction)
        && contentOf(context, format, grid, r, c, facts).fragment.blocks.some((block) =>
          block.type === 'paragraph' && breaksWord(block.layout)));
      broken = { columns: grid.edges, is };
      if (standsAlone(row, format)) memory.broken = broken;
    }
    if (broken.is) return r;
    yield;
  }
  return undefined;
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

function contentWidths(context: Context, format: TableFormat, facts: PageFacts, old?: MeasuredTable): Generator<void, Widths> {
  return byRow(format, old?.widths, (r) => {
    const row = format.rows[r]!, memory = memoryOf(context, row), widths = memory.widths ?? row.cells.map((cell) => contentWidth(context, cell, facts));
    if (!memory.widths && !isDynamic(row)) memory.widths = widths;
    return widths;
  });
}

// The columns' edges as the content of the cells wants them.
function fittedEdges(format: TableFormat, available: number, widths: Widths): readonly number[] {
  const cells = gridCells(format.table), columns = columnCount(format.table, cells);
  return columnEdges(format, available, (row, cell) => {
    const { min, max } = widths[row]![cell]!, { left, right } = spaceAround(format, cells[row]![cell]!, row, columns);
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
      const edges = fittedEdges(format, 0, done(contentWidths(context, format, facts)));
      const own = Math.max(edges.at(-1)!, tableWidth(format, 0) ?? 0);
      min = Math.max(min, own);
      max = Math.max(max, own);
    }
  }
  return { min, max };
}

// Of something that can be done in steps, all of them.
export function done<T>(steps: Generator<void, T>): T {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}
