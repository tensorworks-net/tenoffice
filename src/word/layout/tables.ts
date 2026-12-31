// Puts the rows of a table into the room there is, from the measures of `measure-table.ts`. Rows are broken between lines
// of their cells unless they may not be; header rows come back at the top of every page, but not those of tables in cells; a
// cell merged over several rows is broken wherever the rows are, and what is left of its text makes the last of them higher.
import type { Matrix } from '../../core/paint/scene.ts';
import { blockStarts } from '../../core/text/text.ts';
import type { Note } from '../model.ts';
import { breaksBefore, TOLERANCE } from './breaks.ts';
import { withCellHeight } from './cell-drawings.ts';
import { tableLines, type TableLines } from './borders.ts';
import type { Context } from './context.ts';
import type { Flowed, Stop } from './flow.ts';
import { layCell } from './shape-columns.ts';
import type { PageFacts, TableFormat } from './format.ts';
import type { TableGrid } from './grid.ts';
import type { RowReference } from './notes.ts';
import {
  cellWidth, contentOf, givenHeight, insetsIn, lineRoom, neededHeight, spaceIn, spacingOf, sumOf, textWidth, type MeasuredTable,
} from './measure-table.ts';
import { thicknessOf } from '../../core/text/strokes.ts';
import { turnMatrix, turnOf } from './turn.ts';
import type { CellFragment, CellRest, Cursor, RowFragment, StoryFragment, TableFragment } from './types.ts';

export interface TableRoom {
  readonly measured: MeasuredTable;
  readonly from: Cursor;
  readonly facts: PageFacts;
  readonly context: Context;
  readonly height: number;
  readonly page: number;                   // the height of a whole column, of which that may be what is left
  readonly forced: boolean;                // there is no better place: at least something is put here
  readonly repeatsHeaders?: boolean;       // on every page it goes on to
  readonly enough?: number;                // no page ends here, but after so much another piece of the table is begun
  // How much of the row can stand above its notes, and whether the actual row and its notes fit.
  readonly roomForNotes?: (found: readonly RowReference[], top: number, least: number) => number;
  readonly takeNotes?: (found: readonly RowReference[], bottom: number, forced: boolean) => boolean;
}

export interface LaidTable {
  readonly rows: readonly RowFragment[];
  readonly height: number;
  readonly parted: Pick<TableFragment, 'partedAbove' | 'partedBelow'>;
  readonly next?: Pick<Cursor, 'row' | 'cells'>;
  readonly stop?: Stop;
}

// The rows from a cursor on that go in, or `undefined` if the table should not begin here.
export const layTable = (room: TableRoom): LaidTable | undefined => new TableFlow(room).run();

interface CellContent {
  readonly cell: number;
  readonly content: StoryFragment;
}
interface PlacedRow {
  readonly row: number;
  readonly y: number;
  readonly height: number;
  readonly repeated?: true;
  readonly cells: CellFragment[];          // those of merged cells are added when it is known which rows are here
  readonly rests?: readonly CellRest[];    // what is left of its cells if it is broken
}

const LEAST = 12;                          // points of a row that has to be broken, even if there is less room

class TableFlow {
  readonly #room: TableRoom;
  readonly #format: TableFormat;
  readonly #grid: TableGrid;
  readonly #start: number;                 // the first row
  readonly #rests: ReadonlyMap<string, CellRest>; // of the cells that were begun before
  readonly #placed: PlacedRow[] = [];
  readonly #lines: TableLines;
  #repeated = 0;                           // how many header rows stand here again
  #isParted = false;                       // above its first row here, which then has other lines than between two rows
  #opening: number | undefined;            // how thick the line above its first row here is, if other than between two rows
  #y = 0;

  constructor(room: TableRoom) {
    this.#room = room;
    this.#format = room.measured.format;
    this.#grid = room.measured.grid;
    this.#start = room.from.row ?? 0;
    this.#lines = tableLines(this.#format, room.context.source.formatter.sheet.colors);
    this.#rests = new Map((room.from.cells ?? []).map((rest) => [key(rest.row, rest.cell), rest]));
  }

  // How thick the lines above a row are on this page, also of one that has begun before.
  #above(row: number): number {
    const at = row < this.#repeated ? row : Math.max(row, this.#start);
    return (at === this.#start ? this.#opening : undefined) ?? this.#room.measured.edges[at]!;
  }
  // Below it there has to be room for the line there if the page ends with it. That of the table's last row is in its height.
  #foot(row: number): number {
    const { context, enough, height } = this.#room, isEndless = enough !== undefined || !Number.isFinite(height);
    return isEndless || spacingOf(this.#format, row) ? 0 : lineRoom(context, this.#lines.closing(row).room);
  }
  #lastLine(row: number): number { return row === this.#format.rows.length - 1 ? this.#room.measured.edges.at(-1)! : 0; }

  run(): LaidTable | undefined {
    const { context, measured, from, height: limit, enough } = this.#room, start = this.#start, count = this.#format.rows.length, isSpaced = spacingOf(this.#format, start) > 0;
    this.#repeatHeaders();
    const repeated = this.#repeated;
    if (repeated) {
      // Below repeated headers is their lower line or that of the row, but since Word 2013 there is only as much room as that of the row takes (asked with 16 tables).
      if (!isSpaced) this.#opening = lineRoom(context, this.#lines.above(start, context.headersKeepLine ? repeated - 1 : -1));
    } else if ((start || from.cells) && enough === undefined) {
      if (isSpaced) this.#y = thicknessOf(this.#format.props.borders?.top); // around what is on the page
      else [this.#isParted, this.#opening] = [true, lineRoom(context, this.#lines.opening(start).room)];
    }
    let next: LaidTable['next'], stop: Stop | undefined;
    for (let row = start; row < count; row++) {
      if (enough !== undefined && row > start && this.#y >= enough && !isMergedAbove(this.#grid, row)) { next = { row }; break; }
      const continued = row === start && from.cells?.some((rest) => rest.row === row) === true;
      const first = this.#placed.length === repeated, forced = first && this.#room.forced;
      if (!continued && row > 0 && !first && Number.isFinite(limit) && breaksBefore(this.#firstBlock(row))) {
        next = { row };
        stop = 'page';
        break;
      }
      const { height, cells } = this.#whole(row, continued), top = this.#y, room = limit - top - (row < count - 1 ? this.#foot(row) : 0);
      const whole = height <= room + TOLERANCE;
      if (whole) this.#place(row, height, cells);
      if (whole || this.#part(row, continued, limit - top, false) || (forced && !repeated && this.#part(row, continued, Math.max(limit - top, LEAST), true))) {
        if (this.#takesNotes(forced, continued)) {
          const { rests } = this.#placed.at(-1)!;
          if (!rests) continue;
          next = { row, cells: rests };
          break;
        }
      }
      // A page that has no room beside the header rows is without them. Before Word 2013 the row runs off the end there, which is not done here.
      if (forced && repeated) {
        const body = new TableFlow({ ...this.#room, repeatsHeaders: false }).run();
        // When the header itself is taller than a page, Word leaves the remaining rows
        // a page of their own (word-stops-tables.docx RW5b, word-stops-rows2.docx RW18).
        return body && this.#y >= this.#room.page && context.keepsHeaders ? { ...body, height: Math.max(limit, body.height) } : body;
      }
      if (forced) { // higher than a page and not to be broken: it runs off the end
        this.#place(row, height, cells);
        this.#takesNotes(true);
        continue;
      }
      // Rows that have to stay with the next one go with it, and since Word 2013 header rows do not stay behind alone.
      let at = this.#placed.length;
      while (at > repeated && isKeptWithNext(this.#format, this.#placed[at - 1]!.row)) at--;
      if (at === repeated && this.#room.forced) at = this.#placed.length;
      if (at === repeated || (start === 0 && this.#placed[at - 1]!.row < measured.headerRows && context.keepsHeaders && !this.#room.forced)) return undefined;
      this.#backTo(at);
      next = { row: this.#placed.at(-1)!.row + 1 };
      break;
    }
    const carried = this.#placeMerged(next?.row);
    if (next && carried.length) next = { ...next, cells: [...next.cells ?? [], ...carried] };
    return { rows: this.#placed.map(({ rests: _, ...row }) => row), height: this.#y, parted: {
      ...(this.#isParted && { partedAbove: true }), ...(next && enough === undefined && { partedBelow: true }) }, ...(next && { next }), ...(stop && { stop }) };
  }

  // ---- rows ----

  #repeatHeaders(): void {
    const { context, facts, measured: { rows, ...measured }, from, repeatsHeaders } = this.#room, grid = this.#grid, headerRows = repeatsHeaders ? measured.headerRows : 0;
    if (!headerRows || this.#start < headerRows || (this.#start === 0 && !from.cells)) return;
    this.#repeated = headerRows;
    for (let row = 0; row < headerRows; row++) this.#place(row, rows[row]!, this.#whole(row, false).cells, { repeated: true });
    for (const [r, { cells, y }] of this.#placed.entries()) {
      for (const [c, { rows: covered }] of grid.cells[r]!.entries()) {
        if (covered < 2) continue;
        const { y: top, height: own } = this.#placed[Math.min(r + covered, headerRows) - 1]!;
        cells.push(this.#cellAt(r, c, y, top + own - y, contentOf(context, this.#format, grid, r, c, facts, rows).fragment));
      }
      cells.sort((a, b) => a.x - b.x);
    }
  }

  #place(row: number, height: number, cells: readonly CellContent[], more: Pick<PlacedRow, 'repeated' | 'rests'> = {}): void {
    const y = this.#y;
    this.#placed.push({ row, y, height, cells: cells.map(({ cell, content }) => this.#cellAt(row, cell, y, height, content)), ...more });
    this.#y = y + height;
  }

  #backTo(count: number): void {
    this.#y = this.#placed[count]?.y ?? this.#y;
    this.#placed.length = count;
  }

  // Whether there is room for the footnotes of the last row placed. If not it is taken out again.
  #takesNotes(forced: boolean, continued?: boolean): boolean {
    const { takeNotes, roomForNotes } = this.#room;
    if (!takeNotes) return true;
    const last = this.#placed.at(-1)!, { row } = last;
    let found = this.#notes(last);
    if (roomForNotes && continued !== undefined && !this.#staysWhole(row) && this.#format.rows[row]!.props.height?.rule !== 'exactly') {
      const available = roomForNotes(found, last.y, found.length ? this.#least(row) : 0);
      if (available + TOLERANCE < last.height) {
        this.#backTo(this.#placed.length - 1);
        if (this.#part(row, continued, last.height + this.#foot(row), false, available)) found = this.#notes(this.#placed.at(-1)!);
        else { // A paragraph kept together, for instance, might leave no place to divide the row.
          this.#placed.push(last);
          this.#y = last.y + last.height;
        }
      }
    }
    if (takeNotes(found, this.#y, forced)) return true;
    if (!forced) this.#backTo(this.#placed.length - 1);
    return forced;
  }

  #notes(row: RowFragment): RowReference[] {
    const { context, from } = this.#room, r = row.row;
    const below = (cell: number) => insetsIn(context, this.#format, this.#grid, r)[cell]!.bottom
      + spaceIn(this.#format, this.#grid, r, cell).bottom + this.#foot(r);
    return [...notesInRow(row, this.#format, below)].map(({ note, path, bottom }) =>
      ({ note, place: { block: from.block, path: [0, ...path] }, bottom }));
  }

  // The merged cells that end in a row: the row and cell where each begins.
  #endingIn(row: number): readonly (readonly [number, number])[] {
    const { cells } = this.#grid, found: [number, number][] = [];
    for (const { column, rows } of cells[row]!) {
      if (rows || cells[row + 1]?.some((under) => !under.rows && under.column === column)) continue;
      for (let r = row - 1; r >= 0; r--) {
        const c = cells[r]!.findIndex((above) => above.column === column);
        if (cells[r]![c]?.rows) found.push([r, c]);
        if (cells[r]![c]?.rows !== 0) break;
      }
    }
    return found;
  }

  // How high a row has to be for the rest of a merged cell that ends in it, beside what of the cell is above it on this page.
  #restOfMerged(row: number, [r, c]: readonly [number, number]): number {
    const { context, facts, measured: { rows } } = this.#room, format = this.#format, grid = this.#grid, own = format.rows[r]!.cells[c]!;
    const rest = this.#rests.get(key(r, c)), first = this.#placed[this.#repeated + Math.max(0, r - this.#start)];
    if (turnOf(own.props.direction) || (rest && !rest.from)) return 0;
    const { fragment } = rest ? this.#cell(r, c, Infinity, rest.from) : contentOf(context, format, grid, r, c, facts, rows), space = spaceIn(format, grid, r, c);
    return neededHeight(context, own, insetsIn(context, format, grid, r)[c]!, fragment) + space.top + space.bottom + this.#above(r) + this.#lastLine(row)
      - (this.#y - (first?.y ?? this.#y));
  }

  // All of a row, or what is left of one that was begun on the page before.
  #whole(row: number, continued: boolean): { readonly height: number; readonly cells: readonly CellContent[] } {
    const { context, facts, measured: { rows, edges, needs } } = this.#room, format = this.#format, grid = this.#grid;
    const cells: CellContent[] = [];
    if (format.rows[row]!.props.hidden) return { cells, height: 0 };
    let height = 0;
    for (const [cell, { rows: covered }] of grid.cells[row]!.entries()) {
      if (covered !== 1) continue;
      const rest = continued ? this.#rests.get(key(row, cell)) : undefined;
      if (rest && !rest.from) { cells.push({ cell, content: this.#nothing(row, cell) }); continue; }
      const { fragment: content } = rest?.from ? this.#cell(row, cell, Infinity, rest.from)
        : contentOf(context, format, grid, row, cell, facts, rows);
      cells.push({ cell, content });
      const own = format.rows[row]!.cells[cell]!, space = spaceIn(format, grid, row, cell);
      if (!turnOf(own.props.direction)) height = Math.max(height, neededHeight(context, own, insetsIn(context, format, grid, row)[cell]!, content) + space.top + space.bottom);
    }
    // As high as it is without any pages, unless something of it is above. What is left of a row is again at least as high as
    // the document says (word-line-heights.docx T3b).
    const merged = this.#endingIn(row), { height: needed, given } = needs[row]!, more = this.#above(row) - edges[row]!;
    const isExact = format.rows[row]!.props.height?.rule === 'exactly';
    if (isExact || (!continued && merged.every(([r, c]) => r >= this.#start && !this.#rests.has(key(r, c))))) {
      return { cells, height: rows[row]! + (isExact ? 0 : more) };
    }
    const own = Math.max(given + more, continued ? height + this.#above(row) + this.#lastLine(row) : needed + more);
    return { cells, height: Math.max(own, ...merged.map((cell) => this.#restOfMerged(row, cell))) };
  }

  // Header rows are not divided either: those at the top, and before Word 2013 any row that is said to be one (asked with 220 tables).
  #staysWhole(row: number): boolean {
    const { cantSplit, header } = this.#format.rows[row]!.props, { context, measured } = this.#room;
    return cantSplit === true || row < measured.headerRows || (header === true && !context.keepsHeaders);
  }

  #least(row: number): number {
    return givenHeight(this.#room.context, this.#format.rows[row]!, { above: this.#above(row), last: 0 });
  }

  // Places as much of a row as goes in, if every cell can begin here. `forced`: even if one cannot.
  #part(row: number, continued: boolean, room: number, forced: boolean, textRoom?: number): boolean {
    const { props, cells } = this.#format.rows[row]!, edge = this.#above(row) + this.#foot(row);
    if (props.height?.rule === 'exactly' || ((this.#staysWhole(row) || !Number.isFinite(room)) && !forced)) return false;
    const least = continued && textRoom === undefined ? 0 : this.#least(row);
    if (!forced && least > room + TOLERANCE) return false; // at least that much stays together
    const parts: CellContent[] = [], rests: CellRest[] = [], insets = insetsIn(this.#room.context, this.#format, this.#grid, row);
    const turned: number[] = [];               // they do not go on below, and stand in what the others have filled
    let height = 0;
    for (const [cell, { rows }] of this.#grid.cells[row]!.entries()) {
      if (rows !== 1) continue;
      const rest = continued ? this.#rests.get(key(row, cell)) : undefined, margins = insets[cell]!, { props: { direction } } = cells[cell]!;
      if (rest && !rest.from) { rests.push(rest); parts.push({ cell, content: this.#nothing(row, cell) }); continue; }
      if (turnOf(direction)) { turned.push(cell); rests.push({ row, cell }); continue; }
      const space = spaceIn(this.#format, this.#grid, row, cell), around = margins.top + margins.bottom + space.top + space.bottom;
      // Before a reference that has to move, even fewer lines than fit in a row of its minimum height.
      const own = (textRoom ?? room) - edge - around, { fragment, bottom, next } = this.#cell(row, cell, Math.max(own, 0), rest?.from, !forced);
      if (!forced && (bottom > own + TOLERANCE || (next && emptyCell(fragment)))) return false;
      parts.push({ cell, content: fragment });
      rests.push({ row, cell, ...(next && { from: next }) });
      height = Math.max(height, bottom + around);
    }
    // It may also be a merged cell that has more text than there is room for.
    if (!rests.some((rest) => rest.from) && !this.#endingIn(row).some((cell) => this.#restOfMerged(row, cell) > room + TOLERANCE)) return false;
    if (!rests.some((rest) => rest.from)) height = Math.max(height, room - edge);
    // The line below is part of the height only of the table's last row, as it is where nothing is parted.
    height = Math.min(Math.max(height + edge, least), Math.max(room, height + edge)) - (row < this.#format.rows.length - 1 ? this.#foot(row) : 0);
    const { context, facts } = this.#room;
    for (const cell of turned) parts.push({ cell, content: contentOf(context, this.#format, this.#grid, row, cell, facts, height).fragment });
    this.#place(row, height, parts, { rests });
    return true;
  }

  // Merged cells stand in as many of their rows as are here. Gives what is left of those that go on below, where the next
  // page begins with the row `next`.
  #placeMerged(next: number | undefined): readonly CellRest[] {
    const { from, context, facts, measured } = this.#room, format = this.#format, grid = this.#grid, start = this.#start;
    const last = this.#placed.at(-1)?.row ?? -1, carried: CellRest[] = [];
    // After the repeated headers the rows are consecutive. Both ends of a merged
    // cell are known without walking all the rows on the page for each cell.
    const place = (r: number, c: number, rows: number): void => {
      const first = this.#placed[this.#repeated + Math.max(0, r - start)]!;
      const end = this.#placed[this.#repeated + Math.min(last, r + rows - 1) - start]!;
      const top = first.y, height = end.y + end.height - top, margins = insetsIn(context, format, grid, r)[c]!;
      const rest = this.#rests.get(key(r, c)), goesOn = next !== undefined && next < r + rows;
      const flowed = rest && !rest.from ? undefined
        : goesOn && turnOf(format.rows[r]!.cells[c]!.props.direction) ? contentOf(context, format, grid, r, c, facts, height)
        : goesOn ? this.#cell(r, c, height - margins.top - margins.bottom - this.#above(r), rest?.from, true)
          : rest?.from ? this.#cell(r, c, Infinity, rest.from) : contentOf(context, format, grid, r, c, facts, measured.rows);
      first.cells.push(this.#cellAt(r, c, top, height, flowed?.fragment ?? this.#nothing(r, c)));
      if (goesOn) carried.push({ row: r, cell: c, ...(flowed?.next && { from: flowed.next }) });
    };
    // An earlier page has already told us which cells continue here.
    let added = false;
    if (from.cells && start <= last) for (const { row, cell } of from.cells) if (row < start) {
      place(row, cell, grid.cells[row]![cell]!.rows);
      added = true;
    }
    for (let r = start; r <= last; r++) {
      for (const [c, { rows }] of grid.cells[r]!.entries()) if (rows > 1) {
        place(r, c, rows);
        added = true;
      }
      if (added) this.#placed[this.#repeated + r - start]!.cells.sort((a, b) => a.x - b.x);
      added = false;
    }
    return carried;
  }

  // ---- cells ----

  // `strict`: rather nothing than lines that should not be alone.
  #cell(row: number, cell: number, height: number, at: Cursor | undefined, strict = false): Flowed {
    const { context, facts, measured } = this.#room, { vertical, story } = this.#format.rows[row]!.cells[cell]!;
    // Only the part of the gap that belongs to the new paragraph goes with it to the next page.
    const above = at?.block && !at.offset && context.document.settings.textRules !== 'writer' ? story.format(at.block - 1) : undefined;
    const spaceTaken = above?.kind === 'paragraph' && !context.addsSpacing ? above.after : 0;
    return layCell({ context, facts, x: 0, y: 0, width: textWidth(context, this.#format, this.#grid, row, cell, facts, measured.rows),
      height, spaceAbove: !at || above?.kind === 'paragraph', spaceTaken, isCell: true, holdsFloats: true,
      ...(strict && { occupied: true, isParted: true }), ...(vertical && { vertical }) }, story, at);
  }

  // Of a cell whose text has ended on an earlier page.
  #nothing(row: number, cell: number): StoryFragment {
    const { text } = this.#format.rows[row]!.cells[cell]!.story;
    return { text, from: { block: text.blocks.length }, x: 0, y: 0, width: 0, height: 0, blocks: [], floats: [] };
  }

  #cellAt(row: number, cell: number, top: number, height: number, content: StoryFragment): CellFragment {
    const { context, measured } = this.#room, format = this.#format, grid = this.#grid;
    const { props } = format.rows[row]!.cells[cell]!, margins = insetsIn(context, format, grid, row)[cell]!, place = grid.cells[row]![cell]!, width = cellWidth(grid, place);
    const space = spaceIn(format, grid, row, cell), edge = grid.edges[place.column]!;
    const left = format.props.rtl ? measured.width - edge - width : edge, turn = turnOf(props.direction);
    const box = { x: left + space.left, y: top + space.top,
      width: width - space.left - space.right, height: height - space.top - space.bottom };
    // The margins as the text sees them: before its lines, above the first of them, and both of those across the lines.
    const above = margins.top + this.#above(row), { left: before, right: after, bottom: below } = margins;
    const [x, y, across] = turn === 90 ? [above, after, before + after] : turn === 270 ? [below, before, before + after]
      : [before, above, above + below];
    const share = props.verticalAlign === 'center' ? 0.5 : props.verticalAlign === 'bottom' ? 1 : 0;
    const room = (turn ? box.width : box.height) - across, down = Math.max(room - content.height, 0) * share;
    const text = content.columns || content.floats.length ? withCellHeight(content, -down, room) : content;
    return { row, cell, ...box, ...(turn && { turn }), content: { ...text, x, y: y + down } };
  }

  // What the first paragraph of a row says of breaks counts for the row.
  #firstBlock(row: number): ReturnType<TableFormat['rows'][number]['cells'][number]['story']['format']> {
    return this.#format.rows[row]!.cells[0]?.story.format(0) ?? { kind: 'empty' };
  }
}

// A frame on the first paragraph can be the position of the table itself in a DOC. Only an explicit keep joins rows.
export function isKeptWithNext({ rows }: TableFormat, row: number): boolean {
  const first = rows[row]!.cells[0]?.story.format(0);
  return first?.kind === 'paragraph' && first.props.keepWithNext === true;
}

// Whether a cell goes on from the row before into this one.
const isMergedAbove = ({ cells }: TableGrid, row: number): boolean => cells[row]!.some(({ rows }) => !rows);

const key = (row: number, cell: number): string => `${row}/${cell}`;

// A section keeps the blocks in each of its columns.
function emptyCell(fragment: StoryFragment): boolean {
  if (fragment.columns) return fragment.columns.every(emptyCell);
  return !fragment.floats.length && fragment.blocks.every((block) => block.type === 'empty');
}

// From the coordinates of a cell's text to those of the cell.
export const cellMatrix = ({ turn, width, height }: CellFragment): Matrix => turnMatrix(turn, width, height);

// ---- footnotes in tables ----

interface FoundNote {
  readonly note: Note;
  readonly path: readonly (string | number)[]; // from the text it was looked for in
  readonly bottom: number;                 // of its line, from the top of that text or row
}

function* notesInRow(row: RowFragment, format: TableFormat, below?: (cell: number) => number): Generator<FoundNote> {
  for (const { row: r, cell, content, y } of row.cells) {
    const place = ['rows', r, 'cells', cell, 'content'];
    for (const { note, path, bottom } of notesIn(content, format.rows[r]!.cells[cell]!.story.text)) {
      yield { note, path: [...place, ...path], bottom: y - row.y + content.y + bottom + (below?.(cell) ?? 0) };
    }
  }
}

function* notesIn(fragment: StoryFragment, text: StoryFragment['text']): Generator<FoundNote> {
  if (fragment.columns) for (const column of fragment.columns) yield* notesIn(column, text);
  const starts = blockStarts(text);
  for (const [i, block] of fragment.blocks.entries()) {
    const at = starts[fragment.from.block + i]!;
    if (block.type === 'paragraph') {
      const from = block.layout.lines[block.first]!.start, to = block.layout.lines[block.last - 1]!.end;
      let line = block.first;
      for (const { offset, note } of block.format.notes) if (offset >= from && offset < to) {
        while (line + 1 < block.last && block.layout.lines[line]!.end <= offset) line++;
        const { top, height } = block.layout.lines[line]!;
        yield { note, path: [at + offset], bottom: block.y + block.textTop + top - block.layout.lines[block.first]!.top + height };
      }
    } else if (block.type === 'table') {
      for (const row of block.rows.filter(({ repeated }) => !repeated)) {
        for (const { note, path, bottom } of notesInRow(row, block.format)) yield { note, path: [at, ...path], bottom: block.y + row.y + bottom };
      }
    }
  }
}
