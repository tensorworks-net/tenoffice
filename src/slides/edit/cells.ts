// Cells pasted into cells.
import { Draft } from '../../core/drawing/edit/draft.ts';
import { blockOf, cellPath, insertColumns, insertRows, selectCells, type CellSelection } from '../../core/drawing/edit/table.ts';
import type { DrawingTable, TableFrame } from '../../core/drawing/model.ts';
import { get, type Edit } from '../../core/document/op.ts';
import type { Presentation } from '../model.ts';

// The selected cells as a table of their own.
export function cellsOnly({ columns, rows, ...table }: DrawingTable, { top, left, bottom, right }: NonNullable<ReturnType<typeof blockOf>>): DrawingTable {
  return { ...table, columns: columns.slice(left, right + 1), rows: rows.slice(top, bottom + 1).map((row) => ({ ...row, cells: row.cells.slice(left, right + 1) })) };
}

// What is written in the cells of a table goes into those from the first selected one on, which keep their looks. Where the table
// ends too soon it gets more rows and columns.
export function pasteCells(document: Presentation, selection: CellSelection, { rows, columns }: DrawingTable): Edit<CellSelection> {
  const block = blockOf(document, selection), path = selection.anchor.path.slice(0, -5);
  if (!block || !rows.length) return { ops: [], selection };
  const draft = new Draft(document), { top, left } = block, now = (): DrawingTable => (get(draft.document, path) as TableFrame).table;
  const last = (): CellSelection => {
    const { rows, columns } = now(), row = rows.length - 1, column = columns.length - 1;
    return selectCells(path, { top: row, left: column, bottom: row, right: column });
  };
  const grow = (part: 'rows' | 'columns', wanted: number, add: () => Edit<CellSelection>): void => {
    for (let before = -1; now()[part].length < wanted && now()[part].length > before;) {
      before = now()[part].length;
      draft.add(add().ops);
    }
  };
  grow('rows', top + rows.length, () => insertRows(draft.document, last(), 'below'));
  grow('columns', left + columns.length, () => insertColumns(draft.document, last(), 'right'));
  for (const [r, { cells }] of rows.entries()) for (const [c, { text, merged }] of cells.entries()) {
    const at = cellPath(path, top + r, left + c);
    if (!merged && draft.get(at) && !draft.get([...at, 'merged'])) draft.set([...at, 'text'], text);
  }
  const { rows: { length: height }, columns: { length: width } } = now();
  return { ops: draft.ops, selection: selectCells(path, { top, left, bottom: Math.min(height, top + rows.length) - 1, right: Math.min(width, left + columns.length) - 1 }) };
}
