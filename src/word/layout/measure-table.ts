// How wide the columns of a table are and how high its rows, as if there were no pages. This is remembered; `tables.ts` then
// puts the rows into the room there is.
import type { ContentWidth } from '../../core/text/layout.ts';
import { tableLines } from './borders.ts';
import type { Context } from './context.ts';
import type { Flowed } from './flow.ts';
import type { CellFormat, Edges, PageFacts, RowFormat, Story, TableFormat } from './format.ts';
import { fittedEdges, fixedEdges, narrowedEdges, spacingOf, widthOfTable, type CellNeeds } from './columns.ts';
import { columnCount, gridCells, type GridCell, type TableGrid } from './grid.ts';
import { isVisible, thicknessOf } from '../../core/text/strokes.ts';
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
}
type Widths = readonly (readonly ContentWidth[])[]; // how narrow and how wide the cells' text can be, by row, then by cell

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
  insets?: { readonly props: TableFormat['props']; readonly places: readonly GridCell[]; readonly all: readonly Edges[] };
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
  const cells = gridCells(format.table), beyond = overhang(context, format), room = available + beyond.left + beyond.right;
  const before = format.edited?.before.deref(), known = before && context.memory.tables.get(before);
  const old = known?.available === available && !known.measured.dynamic ? known.measured : undefined;
  const isFixed = format.props.layout === 'fixed', { indent = 0, align = 'start' } = format.props;
  const widths = isFixed && !context.pageless ? undefined : yield* contentWidths(context, format, facts, old), needsOf = widths && needsIn(context, format, cells, widths);
  let grid: TableGrid = { edges: isFixed ? fixedEdges(format, room) : fittedEdges(format, align === 'start' ? room - indent : room, room, needsOf!), cells };
  if (context.pageless && grid.edges.at(-1)! > room) grid = { edges: narrowedEdges(format, grid.edges, room, needsOf!), cells };
  const width = grid.edges.at(-1)!, edges = old?.edges ?? (yield* lineWidths(context, format)), unchanged = old && sameEdges(old.grid.edges, grid.edges);
  if (unchanged) grid = old.grid;
  const needs = yield* byRow(format, unchanged ? old.needs : undefined, (r) => rowNeeds(context, format, grid, r, edges, facts));
  const others = unchanged ? format.edited!.rows : [...needs.keys()], isAsHigh = (r: number): boolean => needs[r]!.height === old!.needs[r]!.height
    && needs[r]!.given === old!.needs[r]!.given && !needs[r]!.merged.length && !old!.needs[r]!.merged.length;
  return { format, grid, x: tableLeft(context, format, available, width, beyond), width, edges,
    rows: unchanged && others.every(isAsHigh) ? old.rows : rowHeights(format, needs),
    headerRows: old?.headerRows ?? countHeaders(format, grid), dynamic: others.some((r) => needs[r]!.dynamic), needs, ...(widths && { widths }) };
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

// How far a table stands out of its room. Until Word 2010 it was the text in a table that lined up with the text around it,
// so the borders stand out by the margins of the cells, but not in tables in cells. Since then the borders are just inside.
export function overhang(context: Context, format: TableFormat): Pick<Edges, 'left' | 'right'> {
  const { tableTextLinesUp, pageless, document, source } = context, first = format.rows[0];
  if (!first || pageless || document.settings.textRules === 'writer' || (tableTextLinesUp && format.nested)) return NO_SPACE;
  if (tableTextLinesUp) {
    // The left of the first cell and the right of the last have twice the spacing if
    // they are outside edges. Include it in the width percentages use (0412-docx.docx).
    const extra = (format.props.rtl && first.cells.length > 1 ? 1 : 2) * spacingOf(format, 0);
    return { left: (first.cells[0]?.margins.left ?? 0) + extra, right: (first.cells.at(-1)?.margins.right ?? 0) + extra };
  }
  const lines = tableLines(format, source.formatter.sheet.colors).down(0);
  return { left: -thicknessOf(lines[0]) / 2, right: -thicknessOf(lines.at(-1)) / 2 };
}

function tableLeft({ pageless, tableTextLinesUp }: Context, { props, rows }: TableFormat, available: number, width: number, { left, right }: Pick<Edges, 'left' | 'right'>): number {
  const align = rows[0]?.props.align ?? props.align ?? 'start';
  if (pageless) return Math.max(0, Math.min(align === 'center' ? (available - width) / 2 : props.indent ?? 0, available - width));
  if (align === 'center') return (available - width) / 2;
  // With unequal margins Word uses the left one even at the right edge.
  if ((align === 'end') !== (props.rtl === true)) return available - width + (tableTextLinesUp ? left : right) - (props.rtl ? props.indent ?? 0 : 0);
  if (props.rtl) return tableTextLinesUp ? -left : 0;
  return (props.indent ?? 0) - left;
}

// A header ends below all the cells begun in it. Repeating part of a merged cell would
// print its first lines over the continuation (word-stops-tables.docx RW10).
const countHeaders = ({ rows }: TableFormat, grid: TableGrid): number => {
  let count = 0;
  for (let row = 0; row < rows.length && (row < count || rows[row]!.props.header); row++) {
    count = Math.max(count, row + 1);
    for (const cell of grid.cells[row]!) count = Math.max(count, row + cell.rows);
  }
  return count;
};

// ---- cells ----

export const cellWidth = (grid: TableGrid, { column, span }: GridCell): number =>
  grid.edges[Math.min(column + span, grid.edges.length - 1)]! - grid.edges[column]!;

// The space around a cell. Between two cells it is that of both, and at the edges of the table Word leaves as much, beside
// the table's own line.
export { spacingOf };
function spaceAround(format: TableFormat, { column, span, rows: covered }: GridCell, row: number, columns: number): Edges {
  const { rows, props } = format, one = spacingOf(format, row), two = 2 * one;
  if (!one) return NO_SPACE;
  const start = column ? one : two, end = column + span < columns ? one : two;
  return { top: row ? one : two + thicknessOf(props.borders?.top), bottom: row + covered < rows.length ? one : two + thicknessOf(props.borders?.bottom),
    left: props.rtl ? end : start, right: props.rtl ? start : end };
}
const NO_SPACE: Edges = { top: 0, right: 0, bottom: 0, left: 0 };

export const spaceIn = (format: TableFormat, grid: TableGrid, row: number, cell: number): Edges =>
  spaceAround(format, grid.cells[row]![cell]!, row, grid.edges.length - 1);

// The room between the sides of a cell and its text. Above and below it is the largest margin in the row, also of merged
// cells that go on in it. Beside it is the cell's own margin, or half of a line that is thicker than two of them: where two
// lines meet, that of the cell itself before its text, and the one that is drawn after it (word-stops-table-borders2.docx
// BT1, word-stops-tables3.docx BT7). But cells with space between them have lines of their own, all inside.
export function insetsIn(context: Context, format: TableFormat, { cells }: TableGrid, r: number): readonly Edges[] {
  const row = format.rows[r]!, { props } = format, places = cells[r]!, memory = memoryOf(context, row), known = memory.insets;
  if (known?.props === props && known.places === places) return known.all;
  const margins = row.cells.map((cell) => cell.margins), most = (side: 'top' | 'bottom'): number => Math.max(0, ...margins.map((own) => own[side]));
  const top = most('top'), bottom = most('bottom'), isSpaced = spacingOf(format, r) > 0;
  const lines = isSpaced ? [] : tableLines(format, context.source.formatter.sheet.colors).down(r);
  const all = context.document.settings.textRules === 'writer' ? margins : margins.map(({ left, right }, c): Edges => {
    const { column, span } = places[c]!, { borders = {} } = row.cells[c]!.props;
    const start = isVisible(borders.start) ? borders.start : lines[column];
    const sides = (isSpaced ? [borders.start, borders.end] : [start, lines[column + span]]).map(thicknessOf), [before = 0, after = 0] = props.rtl ? sides.reverse() : sides;
    return isSpaced ? { top: top + thicknessOf(borders.top), bottom: bottom + thicknessOf(borders.bottom), left: left + before, right: right + after }
      : { top, bottom, left: Math.max(left, before / 2), right: Math.max(right, after / 2) };
  });
  memory.insets = { props, places, all };
  return all;
}

export const sumOf = (heights: readonly number[]): number => heights.reduce((sum, height) => sum + height, 0);

// The width text has in a cell. Turned text runs along the height of the cell: `heights` are those of the table's rows, once
// they are known, or is that of what is here of the cell.
type Heights = readonly number[] | number;
export function textWidth(context: Context, format: TableFormat, grid: TableGrid, row: number, cell: number, facts: PageFacts,
  heights?: Heights): number {
  const own = format.rows[row]!.cells[cell]!, margins = insetsIn(context, format, grid, row)[cell]!, place = grid.cells[row]![cell]!;
  const space = spaceIn(format, grid, row, cell);
  if (!turnOf(own.props.direction)) {
    return Math.max(cellWidth(grid, place) - margins.left - margins.right - space.left - space.right, 1);
  }
  if (heights !== undefined) return Math.max((typeof heights === 'number' ? heights : sumOf(heights.slice(row, row + place.rows))) - margins.top - margins.bottom - space.top - space.bottom, 1);
  return storyWidth(context, own.story, facts).max + 0.1;
}

export const contentOf = (context: Context, format: TableFormat, grid: TableGrid, row: number, cell: number, facts: PageFacts,
  heights?: Heights): Flowed =>
  context.cell(format.rows[row]!.cells[cell]!.story, textWidth(context, format, grid, row, cell, facts, heights), facts,
    format.rows[row]!.cells[cell]!.vertical, true);

// What a row is given. A height it has "at least" leaves out the borders above it and below the last one (word-units2.docx V6),
// and an exact one is all there is but for the line below the last (asked of Word 2021 with 80 tables); before Word 2013 the first also leaves out the margins of the cells, and the second the
// lower one (as in Word's own templates: TimeSheet_TP10173388.dotx, Invoice1_TP10072676.dotx, and Resume1_TP10072681.dotx,
// whose margins differ).
export function givenHeight(context: Context, { props: { height }, cells }: TableFormat['rows'][number], { above, last }: { readonly above: number; readonly last: number }): number {
  if (!height) return 0;
  const isExact = height.rule === 'exactly', margins = cells.map(({ margins: { top, bottom } }) => (isExact ? bottom : top + bottom));
  return height.points + (!isExact ? above + last : context.document.settings.textRules === 'writer' ? 0 : last) + (context.rowsLeaveOutMargins ? Math.max(0, ...margins) : 0);
}

// For Word a line that is thinner than half a point takes no height (732704.docx and 510523.docx, by their pictures).
export const lineRoom = ({ document: { settings } }: Context, thick: number): number => (thick < 0.5 && settings.textRules !== 'writer' ? 0 : thick);

// How thick the lines above each row are, and below the last.
function* lineWidths(context: Context, format: TableFormat): Generator<void, number[]> {
  const { above } = tableLines(format, context.source.formatter.sheet.colors), widths: number[] = [];
  for (let r = 0; r <= format.rows.length; r++) {
    let width = spacingOf(format, Math.min(r, format.rows.length - 1)) ? 0 : lineRoom(context, above(r)); // see `spaceAround`
    // A shared border occupies the next row's top margin to the extent it exceeds that row's
    // own border. Word 2021 does this in both old and new documents (tdf121623.rtf).
    if (width && r > 0 && r < format.rows.length && context.document.settings.textRules !== 'writer') {
      const margin = Math.max(0, ...format.rows[r]!.cells.map(({ margins }) => margins.top));
      if (margin) width = Math.max(width - margin, Math.min(width, lineRoom(context, above(r, -1))));
    }
    widths.push(width);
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
  const above = edges[r]!, last = r === format.rows.length - 1 ? edges[r + 1]! : 0, around = above + last;
  const given = givenHeight(context, row, { above, last });
  if (needs?.cells === places && needs.around === around && needs.given === given && sameEdges(needs.columns, grid.edges)) return needs;
  const merged: { rows: number; height: number }[] = [], upright = cells.some((cell, c) => places[c]!.rows === 1 && !turnOf(cell.props.direction));
  const insets = insetsIn(context, format, grid, r);
  let height = 0;
  for (const [c, cell] of props.hidden ? [] : cells.entries()) {
    const { rows } = places[c]!;
    if (!rows || (props.height?.rule === 'exactly' && rows === 1)
      || (turnOf(cell.props.direction) && (upright || props.height || rows > 1))) continue;
    const { top, bottom } = spaceIn(format, grid, r, c);
    const need = neededHeight(context, cell, insets[c]!, contentOf(context, format, grid, r, c, facts).fragment) + top + bottom + around;
    if (rows > 1) merged.push({ rows, height: need });
    else height = Math.max(height, need);
  }
  const found: RowNeeds = { columns: grid.edges, cells: places, around, height, given, merged, dynamic: isDynamic(row) };
  if (standsAlone(row, format)) memory.needs = found;
  return found;
}

// How far a cell has to reach for what floats in it, even when its last mark is hidden.
export function floatBottom({ drawingsLeaveCells }: Context, floats: StoryFragment['floats']): number {
  let lowest = 0;
  for (const { drawing, y, height } of floats) {
    if (drawing && (drawing.anchor!.wrap === 'none' || (drawingsLeaveCells && drawing.anchor!.inCell === false))) continue;
    lowest = Math.max(lowest, y + height);
  }
  return lowest;
}

// A cell may say that the mark at its end does not count, if there is no text before it in the paragraph. And in Word turned text, which only counts where a row has
// no other, makes it as high as the mark at its end.
export function neededHeight(context: Context, { props }: CellFormat, { top, bottom }: Edges, content: StoryFragment): number {
  const last = content.blocks.at(-1), text = last?.type === 'paragraph' ? last.layout.paragraph : undefined, around = top + bottom;
  if (props.hideMark && text && !text.inlines.length) {
    let height = floatBottom(context, content.floats);
    for (const block of content.blocks) if (block !== last && block.type !== 'empty') height = Math.max(height, block.y + block.height);
    return around + height;
  }
  if (!turnOf(props.direction)) return around + content.height;
  const isWriter = context.document.settings.textRules === 'writer';
  return around + (isWriter || !text ? content.width : context.lines({ ...text, inlines: [] }, content.width, 0).height + BESIDE_TURNED);
}
const BESIDE_TURNED = 0.35;                // Word leaves seven twips beside lines of turned text

// ---- fitting columns to content ----

function contentWidths(context: Context, format: TableFormat, facts: PageFacts, old?: MeasuredTable): Generator<void, Widths> {
  return byRow(format, old?.widths, (r) => {
    const row = format.rows[r]!, memory = memoryOf(context, row), widths = memory.widths ?? row.cells.map((cell) => contentWidth(context, cell, facts));
    if (!memory.widths && !isDynamic(row)) memory.widths = widths;
    return widths;
  });
}

const needsIn = (context: Context, format: TableFormat, cells: TableGrid['cells'], widths: Widths) => {
  const columns = columnCount(format.table, cells), grid = { edges: [], cells };
  return (row: number, cell: number): CellNeeds => {
    const { props } = format.rows[row]!.cells[cell]!, margins = insetsIn(context, format, grid, row)[cell]!, { min, max } = widths[row]![cell]!;
    const { left, right } = spaceAround(format, cells[row]![cell]!, row, columns), space = left + right, around = margins.left + margins.right + space;
    // Fixed-width noWrap protects the requested width, not the length of the whole
    // paragraph (word-stops-tables.docx TS7b). A fitted cell without a preferred
    // width fits its text to the saved grid (word-stops-tables2.docx TS13).
    if (props.fitText && (props.width === undefined || props.width === 'auto')) {
      const { column, span } = cells[row]![cell]!;
      let keep = 0;
      for (let i = column; i < column + span; i++) keep += format.table.columns[i] ?? 0;
      if (keep > 0) return { min: around, max: keep + space, around, space, keep };
    }
    if (props.noWrap && typeof props.width === 'number' && props.width > 0 && context.document.settings.textRules !== 'writer') {
      return { min: min + around, max: max + around, around, space, keep: props.width };
    }
    return { min: (props.noWrap ? max : min) + around, max: max + around, around, space };
  };
};

function contentWidth(context: Context, { story, vertical, props }: CellFormat, facts: PageFacts): ContentWidth {
  const width = storyWidth(context, story, facts);
  if (!turnOf(props.direction)) return width;
  const lines = context.cell(story, width.max + 0.1, facts, vertical, true).fragment.height; // they stand side by side
  return { min: lines + BESIDE_TURNED, max: lines + BESIDE_TURNED };
}

export function storyWidth(context: Context, story: Story, facts: PageFacts): ContentWidth {
  let min = 0, max = 0;
  for (let i = 0; i < story.text.blocks.length; i++) {
    const format = story.format(i);
    if (format.kind === 'empty') continue;
    if (format.kind === 'paragraph') {
      const widths = context.paragraphWidths(format.text(facts, 0));
      min = Math.max(min, widths.min);
      max = Math.max(max, widths.max);
    } else {
      const widths = widthOfTable(format, needsIn(context, format, gridCells(format.table), done(contentWidths(context, format, facts)))), { left, right } = overhang(context, format);
      min = Math.max(min, widths.min - left - right);
      max = Math.max(max, widths.max - left - right);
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
