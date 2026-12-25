// Lays tables out: first as if there were no pages (`measureTable`, which is remembered), then row by row into the room
// there is (`layTable`). Rows are broken between lines of their cells unless they may not be; header rows come back at
// the top of every page; a cell merged over several rows is broken wherever the rows are.
import type { ContentWidth, ParagraphLayout } from '../../core/text/layout.ts';
import type { Matrix } from '../../core/paint/scene.ts';
import { blockStarts } from '../../core/text/text.ts';
import type { Note } from '../model.ts';
import type { Context } from './context.ts';
import { rowEdgeWidths } from './borders.ts';
import { breaksBefore, keepsWithNext, layStory, type Flowed, type Stop } from './flow.ts';
import type { CellFormat, Edges, PageFacts, TableFormat } from './format.ts';
import { columnCount, columnEdges, gridCells, narrowedEdges, tableWidth, type GridCell, type TableGrid } from './grid.ts';
import { turnMatrix, turnOf } from './turn.ts';
import type { CellFragment, CellRest, Cursor, RowFragment, StoryFragment } from './types.ts';

export interface MeasuredTable {
  readonly format: TableFormat;
  readonly grid: TableGrid;
  readonly x: number;                      // from the edge of the column
  readonly width: number;
  readonly rows: readonly number[];        // how high each is when nothing breaks it
  readonly edges: readonly number[];       // how thick the line above each row is, and below the last
  readonly headerRows: number;
}

export function measureTable(context: Context, format: TableFormat, available: number, facts: PageFacts): MeasuredTable {
  const cells = gridCells(format.table), { left, right } = overhang(context, format), room = available + left + right;
  let grid: TableGrid = { edges: columnEdges(format, room), cells };
  if (format.props.layout !== 'fixed' && wordsAreBroken(context, format, grid, facts)) {
    grid = { edges: fittedEdges(context, format, room, facts), cells };
  }
  if (context.pageless && grid.edges.at(-1)! > room) {
    const least = (row: number, cell: number): number => contentWidth(context, format.rows[row]!.cells[cell]!, facts).min;
    grid = { edges: narrowedEdges(grid, room, least), cells };
  }
  const width = grid.edges.at(-1)!, edges = rowEdgeWidths(format, context.source.formatter.sheet.colors);
  return { format, grid, x: tableLeft(context, format, available, width, left), width, edges,
    rows: rowHeights(context, format, grid, edges, facts), headerRows: countHeaders(format) };
}

// Until Word 2010 it was the text in a table that lined up with the text around it, not the borders, which stand out by
// the margins of the cells. Not so in tables in cells.
function overhang({ tableTextLinesUp, pageless }: Context, { rows, nested }: TableFormat): { readonly left: number; readonly right: number } {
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

const cellWidth = (grid: TableGrid, { column, span }: GridCell): number =>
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

const spaceIn = (format: TableFormat, grid: TableGrid, row: number, cell: number): Edges =>
  spaceAround(format, grid.cells[row]![cell]!, row, grid.edges.length - 1);

const sumOf = (heights: readonly number[]): number => heights.reduce((sum, height) => sum + height, 0);

// The width text has in a cell. Turned text runs along the height of the rows: `heights`, once they are known. It makes
// them no higher itself, unless there is no other text in a row.
function textWidth(context: Context, format: TableFormat, grid: TableGrid, row: number, cell: number, facts: PageFacts,
  heights?: readonly number[]): number {
  const own = format.rows[row]!.cells[cell]!, { margins } = own, place = grid.cells[row]![cell]!;
  const space = spaceIn(format, grid, row, cell);
  if (!turnOf(own.props.direction)) {
    return Math.max(cellWidth(grid, place) - margins.left - margins.right - space.left - space.right, 1);
  }
  if (heights) return Math.max(sumOf(heights.slice(row, row + place.rows)) - margins.top - margins.bottom - space.top - space.bottom, 1);
  return storyWidth(context, own, facts).max + 0.1;
}

const contentOf = (context: Context, format: TableFormat, grid: TableGrid, row: number, cell: number, facts: PageFacts,
  heights?: readonly number[]): Flowed =>
  context.cell(format.rows[row]!.cells[cell]!.story, textWidth(context, format, grid, row, cell, facts, heights), facts,
    format.rows[row]!.cells[cell]!.vertical);

// A height a row has "at least" leaves out the border above it, an exact one is all there is.
const leastHeight = ({ height }: TableFormat['rows'][number]['props'], above: number): number => (height ? height.points + above : 0);

function rowHeights(context: Context, format: TableFormat, grid: TableGrid, edges: readonly number[], facts: PageFacts): number[] {
  const heights: number[] = [];
  const merged: { readonly last: number; readonly first: number; readonly height: number }[] = [];
  for (const [r, { props, cells }] of format.rows.entries()) {
    if (props.hidden) { heights.push(0); continue; }
    const last = r === format.rows.length - 1 ? edges[r + 1]! : 0, around = edges[r]! + last;
    let height = 0;
    const upright = cells.some((cell, c) => grid.cells[r]![c]!.rows === 1 && !turnOf(cell.props.direction));
    for (const [c, cell] of cells.entries()) {
      const place = grid.cells[r]![c]!;
      if (!place.rows || (props.height?.rule === 'exactly' && place.rows === 1)
        || (turnOf(cell.props.direction) && (upright || props.height || place.rows > 1))) continue;
      const { top, bottom } = spaceIn(format, grid, r, c);
      const need = neededHeight(cell, contentOf(context, format, grid, r, c, facts).fragment) + top + bottom + around;
      if (place.rows > 1) merged.push({ first: r, last: r + place.rows - 1, height: need });
      else height = Math.max(height, need);
    }
    heights.push(props.height?.rule === 'exactly' ? props.height.points : Math.max(height, leastHeight(props, edges[r]!)));
    // What a merged cell needs beyond its rows makes the last of them higher.
    for (const cell of merged) {
      if (cell.last !== r || props.height?.rule === 'exactly') continue;
      const missing = cell.height - sumOf(heights.slice(cell.first, r + 1));
      if (missing > 0) heights[r]! += missing;
    }
  }
  return heights;
}

function neededHeight(cell: CellFormat, content: StoryFragment): number {
  const { top, bottom } = cell.margins;
  return top + bottom + (turnOf(cell.props.direction) ? content.width : content.height);
}

// ---- fitting columns to content ----

const isWordSpace = (character: string | undefined): boolean => character === undefined || /[\s\u00ad\u200b\-–—/]/.test(character)
  || character > '\u2e7f';

// Whether some line ends in the middle of a word, for want of width.
function wordsAreBroken(context: Context, format: TableFormat, grid: TableGrid, facts: PageFacts): boolean {
  return format.rows.some((row, r) => row.cells.some((cell, c) => {
    if (!grid.cells[r]![c]!.rows || turnOf(cell.props.direction)) return false;
    return contentOf(context, format, grid, r, c, facts).fragment.blocks.some((block) => block.type === 'paragraph'
      && breaksWord(block.layout));
  }));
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

// The columns' edges as the content of the cells wants them.
function fittedEdges(context: Context, format: TableFormat, available: number, facts: PageFacts): readonly number[] {
  const cells = gridCells(format.table), columns = columnCount(format.table, cells);
  return columnEdges(format, available, (row, cell) => {
    const { min, max } = contentWidth(context, format.rows[row]!.cells[cell]!, facts);
    const { left, right } = spaceAround(format, cells[row]![cell]!, row, columns);
    return { min: min + left + right, max: max + left + right };
  });
}

export function contentWidth(context: Context, cell: CellFormat, facts: PageFacts): ContentWidth {
  const { margins, props } = cell, around = margins.left + margins.right, { min, max } = storyWidth(context, cell, facts);
  if (turnOf(cell.props.direction)) { // the lines stand side by side
    const lines = context.cell(cell.story, max + 0.1, facts, cell.vertical).fragment.height + around;
    return { min: lines, max: lines };
  }
  return { min: (props.noWrap ? max : min) + around, max: max + around };
}

function storyWidth(context: Context, { story }: CellFormat, facts: PageFacts): ContentWidth {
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

// ---- into pages ----

export interface TableRoom {
  readonly measured: MeasuredTable;
  readonly from: Cursor;
  readonly facts: PageFacts;
  readonly context: Context;
  readonly height: number;
  readonly forced: boolean;                // there is no better place: at least something is put here
  readonly enough?: number;                // no page ends here, but after so much another piece of the table is begun
  // Makes room for the footnotes of a row that ends at `bottom`. False: there is none.
  readonly takeNotes?: (row: RowFragment, bottom: number, forced: boolean) => boolean;
}

export interface LaidTable {
  readonly rows: readonly RowFragment[];
  readonly height: number;
  readonly next?: Pick<Cursor, 'row' | 'cells'>;
  readonly stop?: Stop;
}

// The rows from a cursor on that go in, or `undefined` if the table should not begin here.
export function layTable(room: TableRoom): LaidTable | undefined {
  const { measured, from, facts, context, height: limit, takeNotes, enough } = room;
  const { format, grid, edges, headerRows } = measured, count = format.rows.length;
  const start = from.row ?? 0;
  const rests = new Map((from.cells ?? []).map((rest) => [key(rest.row, rest.cell), rest]));
  const placed: { row: number; y: number; height: number; repeated?: true; cells: CellFragment[]; rests?: readonly CellRest[] }[] = [];
  let y = 0, next: LaidTable['next'], stop: Stop | undefined;

  const cellAt = (row: number, cell: number, top: number, height: number, content: StoryFragment): CellFragment => {
    const own = format.rows[row]!.cells[cell]!, place = grid.cells[row]![cell]!, width = cellWidth(grid, place);
    const space = spaceIn(format, grid, row, cell);
    const left = format.props.rtl ? measured.width - grid.edges[place.column]! - width : grid.edges[place.column]!;
    const turn = turnOf(own.props.direction), box = { x: left + space.left, y: top + space.top,
      width: width - space.left - space.right, height: height - space.top - space.bottom };
    // The margins as the text sees them: before its lines, above the first of them, and both of those across the lines.
    const above = own.margins.top + edges[row]!, { left: before, right: after, bottom: below } = own.margins;
    const [start, first, across] = turn === 90 ? [above, after, before + after] : turn === 270 ? [below, before, before + after]
      : [before, above, above + below];
    const align = own.props.verticalAlign, share = align === 'center' ? 0.5 : align === 'bottom' ? 1 : 0;
    const free = (turn ? box.width : box.height) - across - content.height;
    return { row, cell, ...box, ...(turn && { turn }), content: { ...content, x: start, y: first + Math.max(free, 0) * share } };
  };

  // All of a row, or what is left of one that was begun on the page before.
  const whole = (row: number, continued: boolean): { height: number; cells: { cell: number; content: StoryFragment }[] } => {
    const cells: { cell: number; content: StoryFragment }[] = [];
    if (format.rows[row]!.props.hidden) return { cells, height: 0 };
    let height = 0;
    for (const [c, place] of grid.cells[row]!.entries()) {
      if (place.rows !== 1) continue;
      const rest = continued ? rests.get(key(row, c)) : undefined;
      if (rest && !rest.from) { cells.push({ cell: c,
        content: nothing(format, row, c, textWidth(context, format, grid, row, c, facts)) }); continue; }
      const content = rest?.from ? layCell(row, c, Infinity, rest.from).fragment : contentOf(context, format, grid, row, c, facts,
        measured.rows).fragment;
      cells.push({ cell: c, content });
      const own = format.rows[row]!.cells[c]!, space = spaceIn(format, grid, row, c);
      if (!turnOf(own.props.direction)) height = Math.max(height, neededHeight(own, content) + space.top + space.bottom);
    }
    return { cells, height: continued ? height + edges[row]! + (row === count - 1 ? edges[count]! : 0) : measured.rows[row]! };
  };

  // `strict`: rather nothing than lines that should not be alone.
  const layCell = (row: number, cell: number, height: number, at: Cursor | undefined, strict = false): Flowed => {
    const own = format.rows[row]!.cells[cell]!, { vertical } = own;
    return layStory({ context, facts, x: 0, y: 0, width: textWidth(context, format, grid, row, cell, facts, measured.rows),
      height, spaceAbove: !at, holdsFloats: true, ...(strict && { occupied: true }), ...(vertical && { vertical }) }, own.story, at);
  };

  const place = (row: number, height: number, cells: { cell: number; content: StoryFragment }[],
    extra: { repeated?: true; rests?: readonly CellRest[] } = {}): void => {
    placed.push({ row, y, height, cells: cells.map(({ cell, content }) => cellAt(row, cell, y, height, content)), ...extra });
    y += height;
  };

  // As much of a row as goes in, if every cell can begin here.
  const part = (row: number, continued: boolean, room: number, forced: boolean): boolean => {
    const { props, cells } = format.rows[row]!;
    if ((props.cantSplit || props.height?.rule === 'exactly' || !Number.isFinite(room)) && !forced) return false;
    if (props.height?.rule === 'exactly') return false;
    if (!forced && !continued && leastHeight(props, edges[row]!) > room + 0.05) return false; // at least that much stays together
    const parts: { cell: number; content: StoryFragment }[] = [], left: CellRest[] = [];
    let height = 0;
    for (const [c, spot] of grid.cells[row]!.entries()) {
      if (spot.rows !== 1) continue;
      const rest = continued ? rests.get(key(row, c)) : undefined, { margins } = cells[c]!;
      if (rest && !rest.from) { left.push(rest); parts.push({ cell: c, content: nothing(format, row, c, 1) }); continue; }
      if (turnOf(cells[c]!.props.direction)) return false;
      const space = spaceIn(format, grid, row, c), around = margins.top + margins.bottom + space.top + space.bottom;
      const own = room - edges[row]! - around;
      const flowed = layCell(row, c, Math.max(own, 0), rest?.from, !forced);
      const lines = flowed.fragment.blocks.some((block) => block.type !== 'empty');
      if (!forced && (flowed.bottom > own + 0.05 || (!lines && flowed.next))) return false;
      parts.push({ cell: c, content: flowed.fragment });
      left.push({ row, cell: c, ...(flowed.next && { from: flowed.next }) });
      height = Math.max(height, flowed.bottom + around);
    }
    if (!left.some((rest) => rest.from)) return false;
    height = Math.min(Math.max(height + edges[row]!, continued ? 0 : leastHeight(props, edges[row]!)),
      Math.max(room, height + edges[row]!));
    place(row, height, parts, { rests: left });
    return true;
  };

  const headers = start >= headerRows && enough === undefined ? sumOf(measured.rows.slice(0, headerRows)) : 0;
  if (headers && (start > 0 || from.cells) && headers < limit / 2) {
    for (let row = 0; row < headerRows; row++) place(row, measured.rows[row]!, whole(row, false).cells, { repeated: true });
  }
  const repeated = placed.length;

  for (let row = start; row < count; row++) {
    if (enough !== undefined && row > start && y >= enough && !isMergedAbove(grid, row)) { next = { row }; break; }
    const continued = row === start && from.cells?.some((rest) => rest.row === row) === true;
    const first = placed.length === repeated, forced = first && room.forced, page = !continued && row > 0 && !first
      && breaksBefore(cellFormat(format, row));
    const { height, cells } = whole(row, continued);
    if (page && Number.isFinite(limit)) { next = { row }; stop = 'page'; break; }
    if (y + height <= limit + 0.05) {
      place(row, height, cells);
      if (!takeNotes || takeNotes(placed.at(-1)! as RowFragment, y, forced)) continue;
      y -= height;
      placed.pop();
    }
    if (part(row, continued, limit - y, false) || (forced && part(row, continued, Math.max(limit - y, 12), true))) {
      const broken = placed.at(-1)!;
      if (!takeNotes || takeNotes(broken as RowFragment, y, forced)) { next = { row, cells: broken.rests! }; break; }
      y -= broken.height;
      placed.pop();
    }
    if (forced) {
      place(row, height, cells); // higher than a page and not to be broken: it runs off the end
      takeNotes?.(placed.at(-1)! as RowFragment, y, true);
      continue;
    }
    // Rows that have to stay with the next one go with it, and headers do not stay behind alone.
    let at = placed.length;
    while (at > repeated && keepsWithNext(cellFormat(format, placed[at - 1]!.row))) at--;
    if (at === repeated && room.forced) at = placed.length;
    if (at === repeated || (start === 0 && placed[at - 1]!.row < headerRows && !room.forced)) return undefined;
    y = placed[at]?.y ?? y;
    placed.length = at;
    next = { row: placed.at(-1)!.row + 1 };
    break;
  }

  // Merged cells stand in as many of their rows as are here, and go on on the next page.
  const last = placed.at(-1)?.row ?? start, carried: CellRest[] = [...(next?.cells ?? [])];
  for (const [r, cells] of grid.cells.entries()) {
    if (r > last) break;
    for (const [c, { rows }] of cells.entries()) {
      if (rows < 2 || r + rows <= start) continue;
      const own = placed.filter((entry) => !entry.repeated && entry.row >= r && entry.row < r + rows);
      if (!own.length) continue;
      const top = own[0]!.y, bottom = own.at(-1)!.y + own.at(-1)!.height, rest = rests.get(key(r, c));
      const goesOn = next !== undefined && next.row! < r + rows, { margins } = format.rows[r]!.cells[c]!;
      const at = r < start ? rest?.from : undefined, done = r < start && rest && !rest.from;
      const width = textWidth(context, format, grid, r, c, facts, measured.rows);
      const flowed = done ? undefined : goesOn ? layCell(r, c, bottom - top - margins.top - margins.bottom - edges[r]!, at) : at
        ? layCell(r, c, Infinity, at) : contentOf(context, format, grid, r, c, facts, measured.rows);
      const fragment = flowed?.fragment ?? nothing(format, r, c, width);
      own[0]!.cells.push(cellAt(r, c, top, bottom - top, fragment));
      own[0]!.cells.sort((a, b) => a.x - b.x);
      if (goesOn) carried.push({ row: r, cell: c, ...(flowed?.next && { from: flowed.next }) });
    }
  }
  if (next && carried.length) next = { ...next, cells: carried };
  return { rows: placed.map(({ rests: _, ...row }) => row), height: y, ...(next && { next }), ...(stop && { stop }) };
}

// Whether a cell goes on from the row before into this one.
const isMergedAbove = ({ cells }: TableGrid, row: number): boolean => cells[row]!.some(({ rows }) => !rows);

const key = (row: number, cell: number): string => `${row}/${cell}`;
const cellFormat = (format: TableFormat, row: number) => format.rows[row]!.cells[0]?.story.format(0) ?? { kind: 'empty' as const };

const nothing = (format: TableFormat, row: number, cell: number, width: number): StoryFragment => {
  const { text } = format.rows[row]!.cells[cell]!.story;
  return { text, from: { block: text.blocks.length }, x: 0, y: 0, width, height: 0, blocks: [], floats: [] };
};

// From the coordinates of a cell's text to those of the cell.
export const cellMatrix = ({ turn, width, height }: CellFragment): Matrix => turnMatrix(turn, width, height);

// ---- footnotes in tables ----

export interface FoundNote {
  readonly note: Note;
  readonly path: readonly (string | number)[]; // from the text it was looked for in
}

export function* notesInRow(row: RowFragment, format: TableFormat): Generator<FoundNote> {
  for (const { row: r, cell, content } of row.cells) {
    const place = ['rows', r, 'cells', cell, 'content'];
    for (const { note, path } of notesIn(content, format.rows[r]!.cells[cell]!.story.text)) yield { note, path: [...place, ...path] };
  }
}

function* notesIn(fragment: StoryFragment, text: StoryFragment['text']): Generator<FoundNote> {
  const starts = blockStarts(text);
  for (const [i, block] of fragment.blocks.entries()) {
    const at = starts[fragment.from.block + i]!;
    if (block.type === 'paragraph') {
      const from = block.layout.lines[block.first]!.start, to = block.layout.lines[block.last - 1]!.end;
      for (const { offset, note } of block.format.notes) if (offset >= from && offset < to) yield { note, path: [at + offset] };
    } else if (block.type === 'table') {
      for (const row of block.rows.filter(({ repeated }) => !repeated)) {
        for (const { note, path } of notesInRow(row, block.format)) yield { note, path: [at, ...path] };
      }
    }
  }
}
