// Where something new is put into a sheet that lies on it: at the active cell.
import type { Edit, Path } from '../../core/document/op.ts';
import type { DrawingSelection } from '../../core/drawing/edit/places.ts';
import type { Frame } from '../../core/drawing/model.ts';
import { editDrawings } from '../../sheets/edit/drawings.ts';
import { cellRect, geometryOf } from '../../sheets/layout/geometry.ts';
import type { Workbook } from '../../sheets/model.ts';
import type { SheetsUi } from './ui.ts';

export function drawingsIn({ view, index, selected: { active } }: SheetsUi, document: Workbook, command: <D>(page: D, list: Path, room: Frame) => Edit<DrawingSelection>): Edit<DrawingSelection> {
  const { fonts } = view.environment, { x, y } = cellRect(geometryOf(document, document.sheets[index]!, fonts), active.row, active.column);
  return editDrawings(document, index, { drawings: [] }, fonts, (page, _, list) => command(page, list, { x, y, width: 420, height: 300 }));
}

// Where something opens that belongs to a cell: below it, as the window has it.
export function below({ view }: SheetsUi, row: number, column: number): { readonly x: number; readonly y: number } {
  const { left, top } = view.seen.getBoundingClientRect(), box = view.boxOf({ top: row, bottom: row, left: column, right: column });
  return { x: left + (box?.x ?? 0), y: top + (box ? box.y + box.height : 0) };
}
