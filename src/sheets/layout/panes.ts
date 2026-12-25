// A sheet in a window: up to four panes, of which frozen ones stay where they are; the headings and the outline beside
// them; and what part of the sheet each shows. Everything here is in points on the screen; `zoom` turns the sheet's into
// these.
import type { Rect } from '../../core/paint/scene.ts';
import type { CellRange } from '../grid.ts';
import type { Sheet, Workbook } from '../model.ts';
import type { SheetEnvironment } from './environment.ts';
import { columnAt, geometryOf, rangeRect, type SheetGeometry } from './geometry.ts';
import { headingSizes, outlineSize } from './headings.ts';
import { measureRows } from './heights.ts';

export type PaneName = 'corner' | 'top' | 'left' | 'main'; // `corner` stays, `top` scrolls across, `left` down

export interface Pane {
  readonly name: PaneName;
  readonly rect: Rect;                     // in the window
  readonly scroll: { readonly x: number; readonly y: number }; // the place of the sheet at its top left
  readonly cells: CellRange;               // that can be seen, some of them in part
}

// The first cell that can be seen in the part that scrolls, and in the split part if there is one.
export interface Scroll {
  readonly row: number;
  readonly column: number;
  readonly dx?: number;                    // how much of that cell is out of sight, in points of the sheet
  readonly dy?: number;
  readonly paneRow?: number;               // of the upper panes and of the left ones, when the window is split and not frozen
  readonly paneColumn?: number;
}

export interface WindowSize {
  readonly width: number;
  readonly height: number;
  readonly zoom?: number;
}

export interface SheetWindow {
  readonly geometry: SheetGeometry;
  readonly zoom: number;
  readonly panes: readonly Pane[];         // `main` comes last
  readonly headings: { readonly width: number; readonly height: number }; // 0 where they are not shown
  readonly outline: { readonly width: number; readonly height: number };
  readonly cells: Rect;                    // the room for all panes
  readonly frozen: boolean;                // rather than split
  readonly divider: { readonly x?: number; readonly y?: number }; // the lines between panes
}

export function windowOf(workbook: Workbook, index: number, scroll: Scroll, { width, height, zoom = 1 }: WindowSize, environment: SheetEnvironment): SheetWindow {
  const sheet = workbook.sheets[index]!, { view = {} } = sheet, geometry = geometryOf(workbook, sheet, environment.fonts);
  const { rows, columns, rtl } = geometry;
  const { split } = view, frozenRows = split ? 0 : view.frozenRows ?? 0, frozenColumns = split ? 0 : view.frozenColumns ?? 0;
  const outline = { width: outlineSize(sheet, 'rows') * zoom, height: outlineSize(sheet, 'columns') * zoom };
  if (frozenRows) measureRows(workbook, index, geometry, scroll.paneRow ?? 0, frozenRows - 1, environment);

  // The rows that will be seen get their heights now, which may bring more of them into sight, or fewer.
  const firstFrozen = Math.min(scroll.paneRow ?? cellRow(view.topLeft), frozenRows);
  const firstColumn = Math.min(scroll.paneColumn ?? cellColumn(view.topLeft), frozenColumns);
  const row = Math.max(scroll.row, frozenRows), column = Math.max(scroll.column, frozenColumns);
  const heads = view.headings === false ? { width: 0, height: 0 } : sizesAt(workbook, geometry, environment, row, height / zoom);
  const headings = { width: heads.width * zoom, height: heads.height * zoom };
  const beginX = outline.width + headings.width, beginY = outline.height + headings.height;
  const room = { width: Math.max(0, width - beginX), height: Math.max(0, height - beginY) };
  const cells: Rect = { x: rtl ? 0 : beginX, y: beginY, ...room };

  const across = split?.x !== undefined ? Math.min(split.x * zoom, room.width)
    : frozenColumns ? (columns.start(frozenColumns) - columns.start(firstColumn)) * zoom : 0;
  const down = split?.y !== undefined ? Math.min(split.y * zoom, room.height) : frozenRows ? (rows.start(frozenRows) - rows.start(firstFrozen)) * zoom : 0;
  const stretchDown = (first: number, dy: number, size: number, limit = Infinity) => {
    let last = first;
    for (let round = 0; round < 6; round++) {
      last = Math.min(limit, rows.at(rows.start(first) + dy + size / zoom));
      if (!measureRows(workbook, index, geometry, first, last, environment)) break;
    }
    return { first, last, from: rows.start(first) + dy };
  };
  const stretchAcross = (first: number, dx: number, size: number, limit = Infinity) => {
    const from = columns.start(first) + dx;
    return { first, last: Math.min(limit, columns.at(from + size / zoom)), from };
  };

  const upper = down > 0 ? stretchDown(split ? scroll.paneRow ?? cellRow(view.topLeft) : firstFrozen, 0, down, split ? Infinity : frozenRows - 1) : undefined;
  const lower = stretchDown(row, scroll.dy ?? 0, room.height - down);
  const before = across > 0
    ? stretchAcross(split ? scroll.paneColumn ?? cellColumn(view.topLeft) : firstColumn, 0, across, split ? Infinity : frozenColumns - 1) : undefined;
  const after = stretchAcross(column, scroll.dx ?? 0, room.width - across);

  const pane = (name: PaneName, r: typeof lower, c: typeof after, x: number, y: number, w: number, h: number): Pane => ({
    name, rect: { x: rtl ? cells.x + room.width - x - w : cells.x + x, y: cells.y + y, width: w, height: h },
    scroll: { x: rtl ? -c.from - w / zoom : c.from, y: r.from }, cells: { top: r.first, left: c.first, bottom: r.last, right: c.last },
  });
  const panes: Pane[] = [];
  if (upper && before) panes.push(pane('corner', upper, before, 0, 0, across, down));
  if (upper) panes.push(pane('top', upper, after, across, 0, room.width - across, down));
  if (before) panes.push(pane('left', lower, before, 0, down, across, room.height - down));
  panes.push(pane('main', lower, after, across, down, room.width - across, room.height - down));
  return {
    geometry, zoom, panes, headings, outline, cells, frozen: !split,
    divider: { ...(before && { x: rtl ? cells.x + room.width - across : cells.x + across }), ...(upper && { y: cells.y + down }) },
  };
}

const cellRow = (cell: string | undefined): number => Math.max(0, Number(/\d+$/.exec(cell ?? '')?.[0] ?? 1) - 1);
const cellColumn = (cell: string | undefined): number => [.../^[A-Z]+/i.exec(cell ?? '')?.[0].toUpperCase() ?? 'A'].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;

const sizesAt = (workbook: Workbook, geometry: SheetGeometry, { fonts }: SheetEnvironment, row: number, height: number) =>
  headingSizes(workbook, fonts, geometry.rows.at(geometry.rows.start(row) + height));

// ---- between the window and the sheet ----

export const toWindow = ({ rect, scroll }: Pane, zoom: number, x: number, y: number): readonly [number, number] =>
  [rect.x + (x - scroll.x) * zoom, rect.y + (y - scroll.y) * zoom];
export const toSheet = ({ rect, scroll }: Pane, zoom: number, x: number, y: number): readonly [number, number] =>
  [scroll.x + (x - rect.x) / zoom, scroll.y + (y - rect.y) / zoom];

const holds = ({ x, y, width, height }: Rect, px: number, py: number): boolean => px >= x && px < x + width && py >= y && py < y + height;
export const paneAt = ({ panes }: SheetWindow, x: number, y: number): Pane | undefined => panes.findLast(({ rect }) => holds(rect, x, y));

export interface VisiblePart {
  readonly pane: PaneName;
  readonly rect: Rect;                     // in the window, cut to the pane
  // Which edges of the range are there to be seen, for the frame of a selection to be left open where it goes on.
  readonly edges: { readonly left: boolean; readonly right: boolean; readonly top: boolean; readonly bottom: boolean };
}

// A range as it is seen in the panes. None: it is out of sight.
export function visibleParts({ panes, geometry, zoom }: SheetWindow, range: CellRange): VisiblePart[] {
  const whole = rangeRect(geometry, range);
  return panes.flatMap((pane): VisiblePart[] => {
    const [left, top] = toWindow(pane, zoom, whole.x, whole.y), right = left + whole.width * zoom;
    const bottom = top + whole.height * zoom, { rect } = pane;
    const x = Math.max(left, rect.x), y = Math.max(top, rect.y), endX = Math.min(right, rect.x + rect.width);
    const endY = Math.min(bottom, rect.y + rect.height);
    if (endX < x || endY < y || (endX === x && whole.width) || (endY === y && whole.height)) return [];
    const near = 0.01;
    const edges = {
      left: left >= rect.x - near, right: right <= rect.x + rect.width + near, top: top >= rect.y - near, bottom: bottom <= rect.y + rect.height + near,
    };
    return [{ pane: pane.name, rect: { x, y, width: endX - x, height: endY - y }, edges }];
  });
}

// Where to scroll for a cell to be seen as a whole, moving as little as possible. The same scroll if it already is.
export function scrollTo(window: SheetWindow, scroll: Scroll, sheet: Sheet, row: number, column: number): Scroll {
  const { geometry: { rows, columns }, panes, zoom } = window, { rect } = panes.at(-1)!;
  const { frozenRows = 0, frozenColumns = 0, split } = sheet.view ?? {};
  const next = (axis: typeof rows, first: number, offset: number, size: number, at: number): { first: number; offset: number } => {
    const from = axis.start(first) + offset, room = size / zoom;
    if (axis.start(at) < from) return { first: at, offset: 0 };
    if (axis.end(at) <= from + room) return { first, offset };
    // The first line with which the wanted one still fits as the last.
    let begin = axis.at(Math.max(0, axis.end(at) - room));
    if (axis.start(begin) < axis.end(at) - room - 0.01) begin = axis.visible(begin + 1) ?? begin;
    return { first: Math.min(begin, at), offset: 0 };
  };
  const down = !split && row < frozenRows ? undefined : next(rows, Math.max(scroll.row, split ? 0 : frozenRows), scroll.dy ?? 0, rect.height, row);
  const across = !split && column < frozenColumns ? undefined
    : next(columns, Math.max(scroll.column, split ? 0 : frozenColumns), scroll.dx ?? 0, rect.width, column);
  const now: Scroll = { ...scroll, ...(down && { row: down.first, dy: down.offset }), ...(across && { column: across.first, dx: across.offset }) };
  return now.row === scroll.row && now.column === scroll.column && (now.dx ?? 0) === (scroll.dx ?? 0) && (now.dy ?? 0) === (scroll.dy ?? 0) ? scroll : now;
}

// Where scrolling by so many points leads, kept to the sheet.
export function scrollBy({ geometry: { rows, columns, rtl } }: SheetWindow, scroll: Scroll, sheet: Sheet, dx: number, dy: number): Scroll {
  const { frozenRows = 0, frozenColumns = 0, split } = sheet.view ?? {};
  const move = (axis: typeof rows, first: number, offset: number, by: number, least: number) => {
    const place = Math.max(axis.start(least), Math.min(axis.total - axis.size(axis.count - 1), axis.start(first) + offset + by));
    const at = Math.max(least, axis.at(place));
    return { at, offset: Math.max(0, place - axis.start(at)) };
  };
  const down = dy ? move(rows, scroll.row, scroll.dy ?? 0, dy, split ? 0 : frozenRows) : undefined;
  const across = dx ? move(columns, scroll.column, scroll.dx ?? 0, rtl ? -dx : dx, split ? 0 : frozenColumns) : undefined;
  return { ...scroll, ...(down && { row: down.at, dy: down.offset }), ...(across && { column: across.at, dx: across.offset }) };
}

export const cellAtPoint = (geometry: SheetGeometry, x: number, y: number): { readonly row: number; readonly column: number } =>
  ({ row: geometry.rows.at(y), column: columnAt(geometry, x) });
