// What lies under and over the cells on the screen, and is not part of any tile: the picture behind a sheet, and what
// there is to see only around the active cell.
import { type Rect, rectPath, type Scene, solid } from '../../core/paint/scene.ts';
import type { Workbook } from '../model.ts';
import { drawingEnvironment } from './drawings.ts';
import { cellsOf, type SheetEnvironment } from './environment.ts';
import { hasList, validationAt } from './extras.ts';
import { cellRect, rangeRect, type SheetGeometry } from './geometry.ts';
import { paintListButton } from './marks.ts';
import { PIXEL } from './sizes.ts';
import { mergeAt } from './merges.ts';

// The picture of a sheet over and over from its beginning. It is not printed.
export function paintBackground(workbook: Workbook, index: number, area: Rect, environment: SheetEnvironment): Scene {
  const { background: image } = workbook.sheets[index]!;
  const size = image === undefined ? undefined : drawingEnvironment(workbook, environment).images?.(image);
  if (image === undefined || !size || size.width <= 0 || size.height <= 0) return [];
  return [{ type: 'path', path: rectPath(area), fill: { type: 'pattern', ...size, tile: [{ type: 'image', image, bounds: { x: 0, y: 0, ...size } }] } }];
}

const SPILL = solid([31, 119, 214, 1]);

// The arrow beside a cell with a list to choose from, and a line around the cells that one formula has filled.
export function paintActive(
  workbook: Workbook, index: number, active: { readonly row: number; readonly column: number }, geometry: SheetGeometry, environment: SheetEnvironment,
): Scene {
  const sheet = workbook.sheets[index]!, { row, column } = active, merge = mergeAt(sheet, row, column);
  const area = cellsOf(workbook, environment).filled(index, row, column), spills = area && sheet.grid.cell(area.top, area.left)?.dynamic;
  const list = hasList(validationAt(sheet, row, column));
  const { x, y, width, height } = area ? rangeRect(geometry, area) : cellRect(geometry, row, column);
  return [
    ...(spills ? [{
      type: 'path', path: rectPath({ x: x - PIXEL / 2, y: y - PIXEL / 2, width, height }), stroke: { paint: SPILL, width: PIXEL },
    } as const] : []),
    ...(list ? paintListButton(merge ? rangeRect(geometry, merge) : cellRect(geometry, row, column), geometry.rtl) : []),
  ];
}
