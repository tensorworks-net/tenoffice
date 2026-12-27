// Tables on slides: how high the rows get, and the cells, borders and texts as items.
import type { DrawingTable, DrawingTableCell, DrawingTableStyle, Frame, TableFrame, TextBody } from '../model.ts';
import { equal } from '../../equal.ts';
import { cellTag, rowTag, tableTag } from '../../paint/tags.ts';
import { rectPath, translation, type Effect, type GroupItem, type Item, type Rect, type Scene, type Tag } from '../../paint/scene.ts';
import { cellLook, cellText, continues, fromStyle, styleOf, type Border, type CellLook } from './cell-look.ts';
import { innerEffects, outerEffects } from './effects.ts';
import type { DrawingEnvironment, PaintEnvironment, TextOwner } from './environment.ts';
import { fillItem } from './fill.ts';
import { forReference, resolveLook, themeFill } from './look.ts';
import { lineItems } from './outline.ts';
import { layoutText, paintText, setDown, type TextLayout } from './text.ts';

export { cellLook, cellText, type CellLook } from './cell-look.ts';

export interface TableLayout {
  readonly columns: readonly number[];     // where they begin, and where the last ends, from the left of the table
  readonly rows: readonly number[];        // the same downwards, grown to take in their texts
  readonly cells: readonly CellLayout[];   // without those that others cover
}
export interface CellLayout {
  readonly row: number;
  readonly column: number;
  readonly box: Rect;                      // in the table, from its top left
  readonly text?: TextLayout;              // likewise
}

const edges = (sizes: readonly number[]): number[] => {
  const found = [0];
  for (const size of sizes) found.push(found.at(-1)! + size);
  return found;
};

// Before 2007 PowerPoint measured letters in whole 576ths of an inch, and has words on one line that miss it by one of them. It
// changes nothing in the tables of later versions (tools/drawing/table-rows.ts).
const SPARE = 0.15;

export function layoutTable(frame: TableFrame, environment: DrawingEnvironment): TableLayout {
  const { table } = frame, across = edges(table.columns.map(({ width }) => width)), total = across.at(-1)!;
  const heights = table.rows.map(({ height }) => height);
  const covered = (cell: DrawingTableCell): boolean => cell.merged !== undefined;
  const places = table.rows.flatMap(({ cells }, row) => cells.flatMap((cell, column) => {
    if (covered(cell) || column >= table.columns.length) return [];
    const lastRow = Math.min(table.rows.length, row + Math.max(1, cell.rowSpan ?? 1)), lastColumn = Math.min(table.columns.length, column + Math.max(1, cell.columnSpan ?? 1));
    const width = across[lastColumn]! - across[column]!, left = table.rtl ? total - across[lastColumn]! : across[column]!;
    return [{ row, column, cell, lastRow, left, width, defaults: cellText(table, row, column, environment) }];
  }));
  const texts = places.map(({ row, column, cell, defaults, width }) => textOf(cell, { drawing: frame, cell: { row, column }, defaults }, width + SPARE, environment));

  // Rows are at least as high as they say, and PowerPoint writes into the frame how high all of them were. If that is no more
  // than they say, it had room for every text. Before 2007 it counted lines, spacing and insets in whole 576ths of an inch, so
  // that some seem to need a trace more here: up to half of one for each line, as 1000 rows of its tables have it
  // (tools/drawing/table-rows.ts). What a cell over several rows needs beyond them, the last one gets.
  const hadRoom = frame.frame !== undefined && Math.abs(frame.frame.height - heights.reduce((sum, height) => sum + height, 0)) < 0.1;
  const trace = (need: number): number => (hadRoom ? 0.2 + 0.0075 * need : 0.01);
  const needs = places.map(({ cell: { body = {} } }, i) => {
    if (body.direction && body.direction !== 'horizontal') return 0;
    return (texts[i]?.block.height ?? 0) + (body.insetTop ?? 3.6) + (body.insetBottom ?? 3.6);
  });
  for (const single of [true, false]) {
    for (const [i, { row, lastRow }] of places.entries()) {
      if ((lastRow === row + 1) !== single) continue;
      const have = heights.slice(row, lastRow).reduce((sum, height) => sum + height, 0);
      if (needs[i]! > have + trace(needs[i]!)) heights[lastRow - 1]! += needs[i]! - have;
    }
  }
  const down = edges(heights);
  return {
    columns: across, rows: down,
    cells: places.map(({ row, column, cell: { text: content, body: own }, lastRow, left, width, defaults }, i) => {
      const y = down[row]!, height = down[lastRow]! - y, room = { width: width + SPARE, height, matrix: translation(left, y) }, natural = texts[i], body = own ?? {};
      const text = natural && standing(natural, [left, y, width, height, own], () => setDown(natural, body, room) ?? layoutText(content, body, room, { drawing: frame, cell: { row, column }, defaults }, environment));
      return { row, column, box: { x: left, y, width, height }, ...(text && { text }) };
    }),
  };
}

// The text of a cell in a box without a height. It is remembered: who writes in one cell waits for that one only.
function textOf(cell: DrawingTableCell, owner: Omit<TextOwner, 'box'>, width: number, environment: DrawingEnvironment): TextLayout | undefined {
  const { paragraphs, fonts, colors } = environment, keys = [paragraphs, fonts, colors, owner.drawing.placeholder, owner.cell, owner.defaults, width] as const, known = laid.get(cell);
  if (known && keys.every((key, i) => (i < 4 ? key === known.keys[i] : equal(key, known.keys[i])))) return known.text;
  const text = layoutText(cell.text, cell.body ?? {}, { width, matrix: translation(0, 0) }, owner, environment);
  laid.set(cell, { keys, text });
  return text;
}
const laid = new WeakMap<DrawingTableCell, { readonly keys: readonly unknown[]; readonly text: TextLayout | undefined }>();

// And where it stands in the table, for as long as that is there.
function standing(natural: TextLayout, place: readonly unknown[], put: () => TextLayout | undefined): TextLayout | undefined {
  const known = stood.get(natural), text = known?.place.every((value, i) => value === place[i]) ? known.text : put();
  if (text !== known?.text || !known) stood.set(natural, { place, text });
  return text;
}
const stood = new WeakMap<TextLayout, { readonly place: readonly unknown[]; readonly text: TextLayout | undefined }>();

// ---- painting ----

// What a table looks like is remembered: whoever drags one waits for no cell of it.
export function paintTable(frame: TableFrame, environment: DrawingEnvironment, at: Pick<Frame, 'x' | 'y'> = frame.frame ?? { x: 0, y: 0 }, layout?: TableLayout): Scene {
  const { table } = frame, keys = [environment, layout, frame.placeholder, frame.frame?.height], known = painted.get(table);
  const items = known && keys.every((key, i) => key === known.keys[i]) ? known.items : itemsOf(frame, environment, layout ?? layoutTable(frame, environment));
  painted.set(table, { keys, items });
  return items.length ? [{ type: 'group', items, transform: translation(at.x, at.y), tag: { role: 'Table', id: tableTag(table) } }] : [];
}
const painted = new WeakMap<DrawingTable, { readonly keys: readonly unknown[]; readonly items: Scene }>();

function itemsOf({ table }: TableFrame, environment: DrawingEnvironment, layout: TableLayout): Scene {
  const cellsOf = Map.groupBy(layout.cells, ({ row }) => row);
  return [
    ...groundOf(table, environment, layout),
    ...table.rows.map(({ cells: own }, row): GroupItem => ({
      type: 'group', tag: { role: 'TR', id: rowTag(table, row) },
      items: (cellsOf.get(row) ?? []).map(({ column, text }): GroupItem => ({ type: 'group', items: lettersOf(text, own[column]!.body, environment), tag: tagOf(table, row, column) })),
    })),
  ];
}

// The same items for a text that stands where it did.
function lettersOf(text: TextLayout | undefined, body: TextBody | undefined, environment: DrawingEnvironment): Scene {
  if (!text) return [];
  const known = lettered.get(text);
  if (known?.body === body && known?.environment === environment) return known.items;
  const items = paintText(text, body, environment);
  lettered.set(text, { body, environment, items });
  return items;
}
const lettered = new WeakMap<TextLayout, { readonly body: TextBody | undefined; readonly environment: DrawingEnvironment; readonly items: Scene }>();

// The fills and borders. They are the same items while only the texts of a table change, by whose columns they are remembered:
// a table that is written in has those of the one before.
function groundOf(table: DrawingTable, environment: DrawingEnvironment, layout: TableLayout): Scene {
  const known = grounds.get(table.columns);
  if (known && known.environment === environment && equal(known.layout.rows, layout.rows) && equal(known.layout.columns, layout.columns) && isSameGround(known.table, table)) return known.items;
  const items = paintGround(table, environment, layout);
  grounds.set(table.columns, { table, environment, layout, items });
  return items;
}
const grounds = new WeakMap<DrawingTable['columns'], { readonly table: DrawingTable; readonly environment: DrawingEnvironment; readonly layout: TableLayout; readonly items: Scene }>();

function isSameGround({ rows: before, ...others }: DrawingTable, { rows, ...rest }: DrawingTable): boolean {
  const cellLike = (a: DrawingTableCell, b: DrawingTableCell | undefined): boolean => a === b
    || (b !== undefined && (['fill', 'borders', 'rowSpan', 'columnSpan', 'merged'] as const).every((key) => equal(a[key], b[key])));
  return equal(others, rest) && rows.length === before.length
    && rows.every((row, i) => row === before[i] || (row.cells.length === before[i]!.cells.length && row.cells.every((cell, j) => cellLike(cell, before[i]!.cells[j]))));
}

function paintGround(table: DrawingTable, environment: DrawingEnvironment, layout: TableLayout): Scene {
  const style = styleOf(table, environment), { columns, rows, cells } = layout;
  const whole: Rect = { x: 0, y: 0, width: columns.at(-1)!, height: rows.at(-1)! };
  const reference = style.background?.style?.fill, behind = table.fill ?? style.background?.fill;
  const background = behind ? fillItem(rectPath(whole), behind, whole, environment)
    : reference && fillItem(rectPath(whole), themeFill(reference, environment), whole, forReference(reference, environment));
  const looks = cells.map(({ row, column }) => cellLook(table, row, column, environment, style));
  const look = [
    background,
    ...cells.map(({ box }, i) => {
      const { fill } = looks[i]!;
      return fill && fillItem(rectPath(box), fill.value, box, fill.environment);
    }),
    ...borderItems(table, layout, looks),
  ].filter((item) => item !== undefined);
  const effects = effectsOf(table, style, whole, environment);
  return effects.length && look.length ? [{ type: 'group', items: look, effects }] : look;
}

function tagOf(table: DrawingTable, row: number, column: number): Tag {
  const { rows, parts = {} } = table, { columnSpan: columns = 1, rowSpan = 1 } = rows[row]!.cells[column]!, isHead = parts.firstRow && row === 0, isSide = parts.firstColumn && column === 0;
  return {
    role: isHead || isSide ? 'TH' : 'TD', id: cellTag(table, row, column), ...(isSide && !isHead && { scope: 'Row' }), ...(columns > 1 && { columns }), ...(rowSpan > 1 && { rows: rowSpan }),
  };
}

// Of the fills and borders; the texts throw no shadow.
function effectsOf({ effects: own }: DrawingTable, { background = {} }: DrawingTableStyle, box: Rect, environment: DrawingEnvironment): Effect[] {
  const effects = own ?? background.effects, look = resolveLook({ ...(background.style && { style: background.style }), ...(effects && { effects }) }, environment).effects;
  return look ? [...innerEffects(look.value, box, look.environment), ...outerEffects(look.value, box, look.environment)] : [];
}

// Between two cells there is one line. Lines that go on over several cells are drawn in one, for the sake of dashes.
function borderItems(table: DrawingTable, { columns, rows, cells }: TableLayout, looks: readonly CellLook[]): Item[] {
  const { rtl } = table;
  const total = columns.at(-1)!, acrossAt = (column: number): number => (rtl ? total - columns[column]! : columns[column]!);
  const horizontal = new Map<string, Border>(), vertical = new Map<string, Border>(), items: Item[] = [];
  const put = (lines: Map<string, Border>, key: string, border: Border | undefined): void => {
    if (border && border.rank >= (lines.get(key)?.rank ?? -1)) lines.set(key, border);
  };
  for (const [i, { row, column, box }] of cells.entries()) {
    const { borders } = looks[i]!, lastRow = rows.findIndex((edge, at) => at > row && Math.abs(edge - rows[row]! - box.height) < 1e-6);
    const lastColumn = columns.findIndex((edge, at) => at > column && Math.abs(edge - columns[column]! - box.width) < 1e-6);
    const [bottom, right] = [lastRow < 0 ? row + 1 : lastRow, lastColumn < 0 ? column + 1 : lastColumn];
    // When a new cell begins on the opposite side, it takes over the line.
    // The style continues across the entire edge, even where an explicit line ends.
    let { top, bottom: below, left, right: beside } = borders;
    for (let c = column; c < right; c++) {
      if (c > column && row && !continues(table, row - 1, c, 'across')) top = fromStyle(top);
      if (c > column && bottom < table.rows.length && !continues(table, bottom, c, 'across')) below = fromStyle(below);
      put(horizontal, `${row}:${c}`, top);
      put(horizontal, `${bottom}:${c}`, below);
    }
    for (let r = row; r < bottom; r++) {
      if (r > row && column && !continues(table, r, column - 1, 'down')) left = fromStyle(left);
      if (r > row && right < table.columns.length && !continues(table, r, right, 'down')) beside = fromStyle(beside);
      put(vertical, `${column}:${r}`, left);
      put(vertical, `${right}:${r}`, beside);
    }
    const { x, y, width, height } = box;
    for (const [border, from, to] of [[borders.diagonalDown, y, y + height], [borders.diagonalUp, y + height, y]] as const) {
      if (border) items.push(...lineItems([[['M', x, from], ['L', x + width, to]]], border.value, border.environment, box));
    }
  }
  const run = (lines: Map<string, Border>, edge: number, count: number, draw: (from: number, to: number, border: Border) => void): void => {
    for (let i = 0; i < count;) {
      const border = lines.get(`${edge}:${i}`), from = i;
      do i++; while (i < count && lines.get(`${edge}:${i}`)?.value === border?.value);
      if (border) draw(from, i, border);
    }
  };
  const bounds: Rect = { x: 0, y: 0, width: total, height: rows.at(-1)! };
  const line = (x1: number, y1: number, x2: number, y2: number, { value, environment }: Border): void => {
    items.push(...lineItems([[['M', x1, y1], ['L', x2, y2]]], value, environment, bounds));
  };
  for (let c = 0; c < columns.length; c++) run(vertical, c, rows.length - 1, (from, to, border) => line(acrossAt(c), rows[from]!, acrossAt(c), rows[to]!, border));
  for (let r = 0; r < rows.length; r++) run(horizontal, r, columns.length - 1, (from, to, border) => line(acrossAt(from), rows[r]!, acrossAt(to), rows[r]!, border));
  return items;
}
