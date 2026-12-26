// What is frozen. The model counts rows and columns from the start of the sheet, as OpenDocument does; `topLeft` is the first cell of
// them that shows. Excel's files, old and new, count from that one: the rows before it are out of reach.
import type { SheetView } from './model.ts';
import { cellName, parseCell } from './refs.ts';

export interface FrozenPane {
  readonly rows: number;                   // that show and are frozen
  readonly columns: number;
  readonly topLeft: string;                // of the window
  readonly paneTopLeft?: string | undefined; // of the part that scrolls. Absent: right beside what is frozen
}

export function readFrozen({ rows, columns, topLeft, paneTopLeft }: FrozenPane): Pick<SheetView, 'frozenRows' | 'frozenColumns' | 'paneTopLeft'> {
  const first = parseCell(topLeft) ?? { row: 0, column: 0 };
  const frozenRows = rows && first.row + rows, frozenColumns = columns && first.column + columns;
  return {
    ...(frozenRows > 0 && { frozenRows }), ...(frozenColumns > 0 && { frozenColumns }),
    ...(paneTopLeft && paneTopLeft !== cellName(frozenRows, frozenColumns) && { paneTopLeft }),
  };
}

// A window whose first cell is behind what is frozen shows all of that.
export function writeFrozen({ frozenRows = 0, frozenColumns = 0, topLeft = 'A1', paneTopLeft }: SheetView): Required<FrozenPane> {
  const { row, column } = parseCell(topLeft) ?? { row: 0, column: 0 };
  const top = frozenRows && row >= frozenRows ? 0 : row, left = frozenColumns && column >= frozenColumns ? 0 : column;
  return {
    rows: frozenRows && frozenRows - top, columns: frozenColumns && frozenColumns - left,
    topLeft: cellName(top, left), paneTopLeft: paneTopLeft ?? cellName(frozenRows, frozenColumns),
  };
}
