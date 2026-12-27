// What is at a point of the window: a cell and what is in it, a heading or the line between two to drag, a drawing, a
// button.
import type { Hit as DrawingHit } from '../../core/drawing/paint/hit.ts';
import type { Rect } from '../../core/paint/scene.ts';
import type { CellRange } from '../grid.ts';
import type { CellComment, Sheet, SheetDrawing, Validation, Workbook } from '../model.ts';
import type { Axis } from './axis.ts';
import { frameOfDrawing } from './anchors.ts';
import { drawingEnvironment } from './drawings.ts';
import type { SheetEnvironment } from './environment.ts';
import { buttonAt, commentAt, hasList, linksIn, validationAt } from './extras.ts';
import { cellRect, rangeRect, type SheetGeometry } from './geometry.ts';
import { levelButtonRects, outlineButtonRect, type OutlineGroup, outlineGroups } from './headings.ts';
import { checkboxRect, filterButtonRect, type FilterState, listButtonRect } from './marks.ts';
import type { ControlPress } from './controls/change.ts';
import { controlAt, isBesideBox } from './controls/press.ts';
import { cellAtPoint, type Pane, type PaneName, paneAt, type SheetWindow, toSheet, visibleParts } from './panes.ts';
import { PIXEL } from './sizes.ts';
import { slicerAt, type SlicerPress } from './slicers/press.ts';
import { mergeAt } from './merges.ts';
import { viewOf } from './view.ts';

type Kind = 'rows' | 'columns';
export type SheetLink = NonNullable<Sheet['links']>[number];

export type SheetHit =
  | { readonly type: 'cell'; readonly row: number; readonly column: number; readonly pane: PaneName; readonly link?: SheetLink; readonly comment?: CellComment }
  | { readonly type: 'filter'; readonly row: number; readonly column: number; readonly state: FilterState }
  | { readonly type: 'list'; readonly row: number; readonly column: number; readonly validation: Validation } // the arrow beside the active cell
  | { readonly type: 'checkbox'; readonly row: number; readonly column: number }
  | { readonly type: 'fillHandle' }
  | { readonly type: 'selectionEdge' }                              // to take it somewhere else
  | { readonly type: 'drawing'; readonly item: SheetDrawing; readonly hits: readonly DrawingHit[]; readonly press?: DrawingPress }
  | { readonly type: 'heading'; readonly kind: Kind; readonly index: number }
  | { readonly type: 'headingEdge'; readonly kind: Kind; readonly index: number } // to size this row or column; it may be a hidden one
  | { readonly type: 'corner' }                                     // where the headings meet: selects everything
  | { readonly type: 'outline'; readonly kind: Kind; readonly group: OutlineGroup }
  | { readonly type: 'level'; readonly kind: Kind; readonly level: number }
  | { readonly type: 'divider'; readonly x: boolean; readonly y: boolean };

// What a click there does, if it is not for taking the drawing.
export type DrawingPress = { readonly on: 'control' } & ControlPress | { readonly on: 'slicer' } & SlicerPress;

export interface HitOptions {
  readonly selection?: readonly CellRange[];
  readonly active?: { readonly row: number; readonly column: number };
  readonly tolerance?: number;             // how far off a line one may be, in points of the screen. For fingers more than the usual 3
}

const holds = ({ x, y, width, height }: Rect, px: number, py: number, more = 0): boolean =>
  px >= x - more && px <= x + width + more && py >= y - more && py <= y + height + more;

export function sheetHit(
  workbook: Workbook, index: number, window: SheetWindow, x: number, y: number, environment: SheetEnvironment, options: HitOptions = {},
): SheetHit | undefined {
  const { tolerance = 3 } = options, { cells, divider, frozen } = window;
  if (!frozen) {
    const onX = divider.x !== undefined && Math.abs(x - divider.x) <= tolerance;
    const onY = divider.y !== undefined && Math.abs(y - divider.y) <= tolerance;
    if ((onX || onY) && holds(cells, x, y)) return { type: 'divider', x: onX, y: onY };
  }
  const pane = paneAt(window, x, y);
  return pane ? inPane(workbook, index, window, pane, x, y, environment, options) : inMargins(workbook.sheets[index]!, window, x, y, tolerance);
}

// ---- over the cells ----

const HANDLE = 6 * PIXEL;

export const fillHandleRect = ({ x, y, width, height }: Rect, rtl = false): Rect =>
  ({ x: (rtl ? x : x + width) - HANDLE / 2, y: y + height - HANDLE / 2, width: HANDLE, height: HANDLE });

function inPane(
  workbook: Workbook, index: number, window: SheetWindow, pane: Pane, x: number, y: number, environment: SheetEnvironment,
  { selection = [], active, tolerance = 3 }: HitOptions,
): SheetHit | undefined {
  const sheet = workbook.sheets[index]!, { geometry, zoom } = window, { rtl } = geometry, [sx, sy] = toSheet(pane, zoom, x, y);
  const near = tolerance / zoom;
  // The arrow and the handle lie over everything.
  if (active) {
    const validation = validationAt(sheet, active.row, active.column), merge = mergeAt(sheet, active.row, active.column);
    const box = merge ? rangeRect(geometry, merge) : cellRect(geometry, active.row, active.column);
    if (box.width && box.height && validation && hasList(validation) && holds(listButtonRect(box, rtl), sx, sy)) return { type: 'list', ...active, validation };
  }
  const [only] = selection;
  const single = selection.length === 1 && only ? visibleParts(window, only).filter((part) => part.pane === pane.name) : [];
  for (const { rect, edges } of single) {
    if (edges.bottom && (rtl ? edges.left : edges.right) && holds(fillHandleRect(rect, rtl), x, y, tolerance / 2)) return { type: 'fillHandle' };
  }

  const drawing = drawingAt(workbook, index, geometry, sx, sy, environment, near);
  if (drawing) return drawing;
  if (!geometry.rows.total || !geometry.columns.total) return undefined;
  if (single.some(({ rect }) => holds(rect, x, y, tolerance / 2) && !holds(rect, x, y, -tolerance / 2))) return { type: 'selectionEdge' };
  return inCell(workbook, index, pane, geometry, sx, sy, environment);
}

// What a click on a form control or a slicer does there.
function pressAt(
  workbook: Workbook, index: number, geometry: SheetGeometry, item: SheetDrawing, x: number, y: number, environment: SheetEnvironment, drags?: number,
): DrawingPress | undefined {
  if (item.control !== undefined) {
    const press = controlAt(workbook, index, geometry, item, x, y, environment, drags);
    return press && { on: 'control', ...press };
  }
  const press = item.slicer && slicerAt(workbook, index, geometry, item, x, y, environment, drags);
  return press && { on: 'slicer', ...press };
}

// The same for a click that has begun on something with `drags`, on a thumb, and is now at another point of the sheet.
export const draggedTo = (
  workbook: Workbook, index: number, geometry: SheetGeometry, item: SheetDrawing, drags: number, x: number, y: number, environment: SheetEnvironment,
): DrawingPress | undefined => pressAt(workbook, index, geometry, item, x, y, environment, drags);

// The drawing in front at a point of the sheet.
export function drawingAt(
  workbook: Workbook, index: number, geometry: SheetGeometry, x: number, y: number, environment: SheetEnvironment, tolerance = 3,
): Extract<SheetHit, { readonly type: 'drawing' }> | undefined {
  const { drawings = [] } = workbook.sheets[index]!, drawn = drawingEnvironment(workbook, environment);
  for (const item of drawings.toReversed()) {
    const frame = frameOfDrawing(item, geometry);
    // Until what paints drawings has been loaded there is an empty frame, which can be taken as well.
    if ((item.control || item.slicer || !environment.drawings) && holds(frame, x, y)) {
      if (item.control && isBesideBox(item, frame, x, y)) continue;
      const press = pressAt(workbook, index, geometry, item, x, y, environment);
      return { type: 'drawing', item, hits: [{ drawing: item.drawing, frame, on: 'fill' }], ...(press && { press }) };
    }
    const hits = environment.drawings?.hitTest([{ ...item.drawing, frame }], x, y, drawn, tolerance) ?? [];
    if (hits.length) return { type: 'drawing', item, hits: hits.map((hit, i) => (i ? hit : { ...hit, drawing: item.drawing })) };
  }
  return undefined;
}

function inCell(workbook: Workbook, index: number, { name }: Pane, geometry: SheetGeometry, x: number, y: number, environment: SheetEnvironment): SheetHit {
  const sheet = workbook.sheets[index]!, at = cellAtPoint(geometry, x, y), merge = mergeAt(sheet, at.row, at.column);
  const row = merge?.top ?? at.row, column = merge?.left ?? at.column;
  const box = merge ? rangeRect(geometry, merge) : cellRect(geometry, row, column);
  const cell = viewOf(workbook, index, { top: row, left: column, bottom: row, right: column }, environment).at(row, column);
  const { look } = cell;
  const state = buttonAt(sheet, row, column, look.format.pivotButton);
  if (state && holds(filterButtonRect(box, geometry.rtl), x, y)) return { type: 'filter', row, column, state };
  if (look.format.checkbox && typeof cell.value === 'boolean' && holds(checkboxRect(box, look), x, y)) return { type: 'checkbox', row, column };
  const link = linksIn(sheet).at(row, column)[0]?.value, comment = commentAt(sheet, row, column);
  return { type: 'cell', row, column, pane: name, ...(link && { link }), ...(comment && { comment }) };
}

// ---- in the headings ----

function inMargins(sheet: Sheet, window: SheetWindow, x: number, y: number, tolerance: number): SheetHit | undefined {
  const { geometry, cells, outline, headings, zoom, panes } = window, { rtl } = geometry, isAbove = y < cells.y;
  const isBeside = rtl ? x >= cells.x + cells.width : x < cells.x;
  const beside = rtl ? cells.x + cells.width + headings.width + outline.width - x : x;    // from the outer edge
  if (isAbove && isBeside) {
    for (const kind of ['rows', 'columns'] as const) {
      const from = kind === 'rows' ? [0, outline.height] : [outline.width, 0];
      const level = levelButtonRects(sheet, kind).findIndex((box) => holds(box, (beside - from[0]!) / zoom, (y - from[1]!) / zoom));
      if (level >= 0) return { type: 'level', kind, level: level + 1 };
    }
    return beside >= outline.width && y >= outline.height ? { type: 'corner' } : undefined;
  }
  if (!isAbove && !isBeside) return undefined;
  const kind: Kind = isAbove ? 'columns' : 'rows';
  const pane = panes.findLast(({ rect }) => (isAbove ? x >= rect.x && x < rect.x + rect.width : y >= rect.y && y < rect.y + rect.height));
  if (!pane) return undefined;
  const [sx, sy] = toSheet(pane, zoom, x, y), along = isAbove ? (rtl ? -sx : sx) : sy, axis = geometry[kind];
  if (isAbove ? y < outline.height : beside < outline.width) {
    const point = isAbove ? [sx, y / zoom] as const : [beside / zoom, sy] as const, { cells: seen } = pane;
    const group = outlineGroups(sheet, kind, isAbove ? seen.left : seen.top, isAbove ? seen.right : seen.bottom)
      .find((group) => { const box = outlineButtonRect(geometry, kind, group); return box !== undefined && holds(box, point[0], point[1]); });
    return group && { type: 'outline', kind, group };
  }
  return headingHit(axis, kind, along, tolerance / zoom);
}

function headingHit(axis: Axis, kind: Kind, along: number, near: number): SheetHit | undefined {
  // The blank space beyond the sheet is not the edge of its last row. If everything is hidden,
  // the first row or column can still be pulled out from the origin.
  if (along > axis.total + near) return undefined;
  if (!axis.total) return { type: 'headingEdge', kind, index: 0 };
  const index = axis.at(along);
  const before = along - axis.start(index), after = axis.end(index) - along, reach = Math.min(near, axis.size(index) / 3);
  if (after <= reach) return { type: 'headingEdge', kind, index };
  // On the far side of the line lies what is hidden there, and can be pulled out.
  if (before <= reach && index > 0) return { type: 'headingEdge', kind, index: index - 1 };
  return { type: 'heading', kind, index };
}
