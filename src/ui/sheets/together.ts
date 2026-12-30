// Several people at one workbook: what of it is seen, for somebody else who is to see the same (kit/place.ts), and where the others are in it.
import type { Other } from '../../core/edit/presence.ts';
import { frameMatrix } from '../../core/drawing/geometry/transform.ts';
import { entryOf } from '../../core/entries.ts';
import { transformRect } from '../../core/paint/bounds.ts';
import { PIXELS_PER_POINT } from '../../core/paint/show.ts';
import { selected } from '../../sheets/edit/selection.ts';
import { areCells, isText, sheetOf, type WorkbookSelection } from '../../sheets/input/index.ts';
import { frameOfDrawing } from '../../sheets/layout/anchors.ts';
import { paneAt, toWindow } from '../../sheets/layout/panes.ts';
import type { Box, Seen } from '../kit/others.ts';
import { numberIn, partsOf, zoomLike } from '../kit/place.ts';
import type { SheetsUi } from './ui.ts';

export interface SheetPlace {
  readonly sheet: string;                  // its id
  readonly row: number;                    // the first that is seen where it scrolls, and how much of it is out of sight
  readonly column: number;
  readonly dx: number;
  readonly dy: number;
  readonly zoom: number;
  readonly width: number;                  // so much is seen from side to side of what there is in it, in points
}

const LAST = 2 ** 20;                      // rows, of which there are more than columns

export function placeIn({ view, sheet, zoom: { now: zoom } }: SheetsUi): SheetPlace {
  const { row, column, dx = 0, dy = 0 } = view.scroll, { window: { geometry: { columns }, panes, headings, outline } } = view, seen = panes.at(-1)!.rect.width / zoom;
  const last = Math.max(sheet.grid.used?.right ?? 0, column), within = columns.end(last) - columns.start(column) - dx, before = panes.length > 1 ? panes.find(({ name }) => name === 'left')?.rect.width ?? 0 : 0;
  return { sheet: sheet.id, row, column, dx: Math.round(dx), dy: Math.round(dy), zoom, width: Math.round((headings.width + outline.width + before) / zoom + Math.min(seen, Math.max(within, 0) + 24)) };
}

export function goToPlace(ui: SheetsUi, place: unknown): void {
  const { sheet, ...rest } = partsOf(place), [row, column, dx, dy] = ['row', 'column', 'dx', 'dy'].map((name) => numberIn(entryOf(rest, name), 0, LAST)), zoom = numberIn(rest['zoom'], 0.1, 10), width = numberIn(rest['width'], 1, 1e5), { view } = ui;
  const index = ui.document.sheets.findIndex(({ id }) => id === sheet), { rows: { count: rows }, columns: { count: columns } } = view.window.geometry;
  if (index < 0 || row === undefined || column === undefined || row >= rows || column >= columns) return;
  if (index !== ui.index) ui.input.show(index);
  if (ui.index !== index) return;          // what is being written in a cell cannot be entered
  if (zoom && width) zoomLike(ui.zoom, zoom, view.size.width / PIXELS_PER_POINT, width);
  ui.goal = undefined;                     // it is not one's own cell that is to be seen
  view.scroll = { row: Math.floor(row), column: Math.floor(column), dx: dx ?? 0, dy: dy ?? 0 };
  view.now();
}

export function seenIn(ui: SheetsUi, { name, color, selection }: Other<WorkbookSelection>): Seen | undefined {
  const { view, document } = ui, { window } = view;
  if (!selection || sheetOf(selection) !== ui.index) return undefined;
  if (areCells(selection)) {
    const boxes = selected(document, selection).ranges.slice(0, 20).flatMap((range): Box[] => { const box = view.boxOf(range); return box ? [[box.x, box.y, box.width, box.height]] : []; });
    return boxes[0] && { name, color, at: [boxes[0][0], boxes[0][1]], boxes, isBrief: true };
  }
  const paths = isText(selection) ? [selection.focus.path] : selection.drawings.map(({ path }) => path);
  const boxes = paths.flatMap((path): Box[] => {
    const item = ui.sheet.drawings?.[path[3] as number], frame = item && frameOfDrawing(item, window.geometry), pane = window.panes.at(-1)!;
    if (!frame) return [];
    const { x, y, width, height } = transformRect(frameMatrix(frame), { x: 0, y: 0, width: frame.width, height: frame.height }), [left, top] = toWindow(pane, window.zoom, x, y), k = PIXELS_PER_POINT;
    const isSeen = [[left, top], [left + width * window.zoom, top + height * window.zoom]].some(([across, down]) => paneAt(window, across!, down!) === pane);
    return isSeen ? [[left * k, top * k, width * window.zoom * k, height * window.zoom * k]] : [];
  });
  return boxes[0] && { name, color, at: [boxes[0][0], boxes[0][1]], boxes, isBrief: true };
}
