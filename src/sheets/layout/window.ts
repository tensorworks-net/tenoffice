// All that a window of a sheet shows as one scene: panes and headings, groups, what is selected, drawings and notes.
import type { Item, Matrix, Page, PathCommand, Rect, Scene } from '../../core/paint/scene.ts';
import { rectPath, solid } from '../../core/paint/scene.ts';
import { type CellRange, WHOLE_SHEET } from '../grid.ts';
import type { Sheet, Workbook } from '../model.ts';
import type { PaintOptions } from './cells.ts';
import { drawingsIn, paintDrawings } from './drawings.ts';
import type { SheetEnvironment } from './environment.ts';
import { type HeadingColors, type HeadingState, paintLevelButtons, paintOutline } from './headings.ts';
import { fillHandleRect } from './hit.ts';
import { paintNotes } from './notes.ts';
import { paintActive, paintBackground } from './overlay.ts';
import { type Pane, type SheetWindow, visibleParts } from './panes.ts';
import { PIXEL } from './sizes.ts';
import { SheetTiles } from './tiles.ts';
import { mergeAt } from './merges.ts';

export interface WindowPaintOptions extends Pick<PaintOptions, 'pixel' | 'gridLines' | 'marks' | 'editing'> {
  readonly tiles?: SheetTiles;             // keeps what has been painted while one scrolls
  readonly selection?: readonly CellRange[];
  readonly active?: { readonly row: number; readonly column: number };
  readonly color?: readonly [red: number, green: number, blue: number]; // of what is selected
  readonly hasHandle?: boolean;            // false: what is selected cannot be filled into the cells beside it
  readonly found?: readonly CellRange[];   // what somebody is looking for
  readonly headings?: Partial<HeadingColors>;
  readonly over?: Scene;                   // on top of the drawings, in points of the sheet: `marks` of sheets/input
}

const GREEN = [16, 124, 65] as const, FOUND = solid([245, 197, 66, 0.42]), LINE = solid([177, 177, 177, 1]), WHITE = solid([255, 255, 255, 1]);

export function paintWindow(workbook: Workbook, index: number, window: SheetWindow, environment: SheetEnvironment, options: WindowPaintOptions = {}): Page {
  const { cells, headings, outline } = window, width = outline.width + headings.width + cells.width, height = cells.y + cells.height;
  return { width, height, scene: [
    ...window.panes.map((pane) => paintPane(workbook, index, window, pane, environment, options)),
    ...paintDividers(window), ...paintMargins(workbook, index, window, width, environment, options),
  ] };
}

// Paints what comes into sight next, a few cells at a time for as long as `hasTime`, so that no frame has to paint all of it. For
// after a window was painted, with the same options. False: there is no more to do.
export function paintAhead(
  workbook: Workbook, index: number, window: SheetWindow, environment: SheetEnvironment, options: WindowPaintOptions & { readonly tiles: SheetTiles }, hasTime: () => boolean,
): boolean {
  const pane = window.panes.at(-1);        // the one that scrolls both ways
  while (pane && hasTime()) if (!options.tiles.ahead(workbook, index, pane.cells, window.geometry, environment, tileOptions(window, options))) return false;
  return pane !== undefined;
}

const placed = (clip: Rect, transform: Matrix, items: Scene): Item => ({ type: 'group', clip: rectPath(clip), items: [{ type: 'group', transform, items }] });

// What the looks of the cells hang on. The rest is painted over them.
const tileOptions = ({ zoom }: SheetWindow, { pixel = PIXEL / zoom, gridLines, marks, editing }: WindowPaintOptions): PaintOptions => ({ pixel, gridLines, marks, editing });

function paintPane(workbook: Workbook, index: number, window: SheetWindow, pane: Pane, environment: SheetEnvironment, options: WindowPaintOptions): Item {
  const { tiles = new SheetTiles(), selection = [], active, color = GREEN, over = [], found = [], hasHandle = true } = options, { geometry, zoom } = window, { rect, scroll, cells } = pane;
  const sheet = workbook.sheets[index]!, seen: Rect = { ...scroll, width: rect.width / zoom, height: rect.height / zoom };
  const painted = tiles.tiles(workbook, index, cells, geometry, environment, tileOptions(window, options));
  return placed(rect, [zoom, 0, 0, zoom, rect.x - scroll.x * zoom, rect.y - scroll.y * zoom], [
    ...paintBackground(workbook, index, seen, environment),
    ...painted.map(({ item }) => item),
    ...(active ? paintActive(workbook, index, active, geometry, environment) : []),
    // The frame is as wide at every zoom, so it is painted in the measures of the window.
    { type: 'group', transform: [1 / zoom, 0, 0, 1 / zoom, scroll.x - rect.x / zoom, scroll.y - rect.y / zoom], items: [...paintFound(window, pane, found), ...paintSelection(sheet, window, pane, selection, active, color, hasHandle)] },
    ...paintDrawings(workbook, index, drawingsIn(sheet, geometry, seen), geometry, environment), ...over,
    ...paintNotes(workbook, sheet, seen, geometry, environment),
  ]);
}

function paintFound(window: SheetWindow, { name, cells }: Pane, found: readonly CellRange[]): Scene {
  const seen = found.filter(({ top, bottom, left, right }) => top <= cells.bottom && bottom >= cells.top && left <= cells.right && right >= cells.left);
  return seen.flatMap((range) => visibleParts(window, range).filter(({ pane }) => pane === name).map(({ rect }): Item => ({ type: 'path', path: rectPath(rect), fill: FOUND })));
}

function paintSelection(
  sheet: Sheet, window: SheetWindow, { name }: Pane, selection: readonly CellRange[], active: WindowPaintOptions['active'], color: readonly [number, number, number], canFill: boolean,
): Scene {
  const { rtl } = window.geometry, shade = solid([...color, 0.12]), ink = solid([...color, 1]), isSingle = selection.length === 1;
  const partOf = (range: CellRange) => visibleParts(window, range).find(({ pane }) => pane === name);
  const current = active && partOf(mergeAt(sheet, active.row, active.column) ?? { top: active.row, bottom: active.row, left: active.column, right: active.column });
  const items = selection.flatMap((range): Item[] => {
    const part = partOf(range);
    if (!part) return [];
    const { rect, edges } = part, right = rect.x + rect.width, bottom = rect.y + rect.height, lines: PathCommand[] = [];
    if (edges.top) lines.push(['M', rect.x, rect.y], ['L', right, rect.y]);
    if (edges.right) lines.push(['M', right, rect.y], ['L', right, bottom]);
    if (edges.bottom) lines.push(['M', right, bottom], ['L', rect.x, bottom]);
    if (edges.left) lines.push(['M', rect.x, bottom], ['L', rect.x, rect.y]);
    const isActive = active && holds(range, active.row, active.column), hasHandle = canFill && isSingle && edges.bottom && (rtl ? edges.left : edges.right);
    return [
      // The active cell is left out, and is white in a shaded range.
      { type: 'path', path: [...rectPath(rect), ...(isActive && current ? rectPath(current.rect) : [])], fill: shade, rule: 'evenodd' },
      ...(lines.length ? [{ type: 'path', path: lines, stroke: { paint: ink, width: (isSingle ? 2 : 1) * PIXEL, cap: 'square' } } as const] : []),
      ...(hasHandle ? [{ type: 'path', path: rectPath(fillHandleRect(rect, rtl)), fill: ink, stroke: { paint: WHITE, width: PIXEL } } as const] : []),
    ];
  });
  return isSingle || !current ? items : [...items, { type: 'path', path: rectPath(current.rect), stroke: { paint: ink, width: PIXEL } }];
}

const holds = ({ top, left, bottom, right }: CellRange, row: number, column: number): boolean => row >= top && row <= bottom && column >= left && column <= right;

function paintDividers({ divider: { x, y }, cells, frozen }: SheetWindow): Scene {
  const path: PathCommand[] = [];
  if (x !== undefined) path.push(['M', x, cells.y], ['L', x, cells.y + cells.height]);
  if (y !== undefined) path.push(['M', cells.x, y], ['L', cells.x + cells.width, y]);
  return path.length ? [{ type: 'path', path, stroke: { paint: LINE, width: frozen ? PIXEL : 4 * PIXEL } }] : [];
}

// ---- beside the cells ----

function paintMargins(workbook: Workbook, index: number, window: SheetWindow, across: number, environment: SheetEnvironment, options: WindowPaintOptions): Scene {
  const { geometry, zoom, panes, headings, outline, cells } = window, { rtl } = geometry, sheet = workbook.sheets[index]!, { tiles = new SheetTiles(), selection = [], headings: colors = {} } = options;
  const pixel = PIXEL / zoom, beside = rtl ? cells.width : outline.width, strip = rtl ? across - outline.width : 0, items: Item[] = [];
  const statesOf = (from: 'top' | 'left', to: 'bottom' | 'right', start: 'top' | 'left', end: 'bottom' | 'right') => (at: number): HeadingState => {
    const over = selection.filter((range) => range[from] <= at && at <= range[to]);
    return !over.length ? 'plain' : over.some((range) => range[start] === 0 && range[end] === WHOLE_SHEET[end]) ? 'selected' : 'active';
  };
  const mirrored = (scene: Scene): Scene => (rtl ? scene.map((item): Item => (item.type === 'text' ? { ...item, x: outline.width / zoom - item.x - (item.width ?? 0) }
    : { type: 'group', transform: [-1, 0, 0, 1, outline.width / zoom, 0], items: [item] })) : scene);
  for (const { rect, scroll, cells: seen } of panes) {
    const x = rect.x - scroll.x * zoom, y = rect.y - scroll.y * zoom, columns = [seen.left, seen.right] as const, rows = [seen.top, seen.bottom] as const;
    if (rect.y === cells.y) {
      if (headings.height) items.push(placed({ x: rect.x, y: outline.height, width: rect.width, height: headings.height }, [zoom, 0, 0, zoom, x, outline.height],
        tiles.headings.paint('columns', workbook, geometry, ...columns, environment, { pixel, colors, size: headings.height / zoom, states: statesOf('left', 'right', 'top', 'bottom') })));
      if (outline.height) items.push(placed({ x: rect.x, y: 0, width: rect.width, height: outline.height }, [zoom, 0, 0, zoom, x, 0], paintOutline(sheet, geometry, 'columns', ...columns)));
    }
    if (rtl ? Math.abs(rect.x + rect.width - cells.x - cells.width) < 0.01 : rect.x === cells.x) {
      if (headings.width) items.push(placed({ x: beside, y: rect.y, width: headings.width, height: rect.height }, [zoom, 0, 0, zoom, beside, y],
        tiles.headings.paint('rows', workbook, geometry, ...rows, environment, { pixel, colors, size: headings.width / zoom, states: statesOf('top', 'bottom', 'left', 'right') })));
      if (outline.width) items.push(placed({ x: strip, y: rect.y, width: outline.width, height: rect.height }, [zoom, 0, 0, zoom, strip, y], mirrored(paintOutline(sheet, geometry, 'rows', ...rows))));
    }
  }
  if (headings.width && headings.height) items.push(...paintCorner({ x: beside, y: outline.height, ...headings }, rtl));
  if (outline.width) items.push({ type: 'group', transform: [zoom, 0, 0, zoom, strip, outline.height], items: mirrored(paintLevelButtons(sheet, 'rows', environment.fonts)) });
  if (outline.height) items.push({ type: 'group', transform: [zoom, 0, 0, zoom, beside, 0], items: paintLevelButtons(sheet, 'columns', environment.fonts) });
  return items;
}

// Where the headings meet: what one clicks to select everything.
function paintCorner({ x, y, width, height }: Rect, rtl: boolean): Scene {
  const right = x + width - 3 * PIXEL, left = x + 3 * PIXEL, bottom = y + height - 3 * PIXEL, size = Math.min(width, height) - 7 * PIXEL;
  return [
    { type: 'path', path: rectPath({ x, y, width, height }), fill: solid([230, 230, 230, 1]) },
    { type: 'path', path: rtl ? [['M', left, bottom], ['L', left, bottom - size], ['L', left + size, bottom], ['Z']] : [['M', right, bottom], ['L', right, bottom - size], ['L', right - size, bottom], ['Z']], fill: LINE },
  ];
}
