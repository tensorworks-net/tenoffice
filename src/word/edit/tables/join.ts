// Rows of one table put into another, which may have other columns.
import { chain, type Op, type Path } from '../../../core/document/op.ts';
import { edited, mapSelection, textOf, type TextEdit, type TextSelection } from '../../../core/text/edit/index.ts';
import { blockStarts, isParagraph } from '../../../core/text/text.ts';
import { gridCells } from '../../layout/grid.ts';
import type { Table, TableRow, WordDocument } from '../../model.ts';
import { gridWidth, selectedCells } from '../cells.ts';
import { nothing } from '../text.ts';
import { whole } from '../whole.ts';
import { rowLook, setRow } from './parts.ts';

// The operations that put rows before the row `at` of the table at `path`. They take their widths from the columns there; if
// they have more columns, it gets more.
export function takeRows(document: WordDocument, path: Path, table: Table, at: number, from: Table): Op[] {
  const width = gridWidth(table), wider = Math.max(width, gridWidth(from)), columns = Array.from({ length: wider }, (_, i) => table.columns[i] ?? from.columns[i] ?? 36), grid = gridCells(from);
  const rows = from.rows.map(({ props, cells }, r): TableRow => {
    const end = grid[r]!.length ? grid[r]!.at(-1)!.column + grid[r]!.at(-1)!.span : 0, { columnsAfter: _, header, ...look } = rowLook(props);
    return {
      props: { ...look, ...(wider > end && { columnsAfter: wider - end }) },
      cells: cells.map((cell, c) => {
        const { column, span } = grid[r]![c]!;
        return typeof cell.props.width === 'number' ? { ...cell, props: { ...cell.props, width: columns.slice(column, column + span).reduce((sum, one) => sum + one, 0) } } : cell;
      }),
    };
  });
  return [
    ...(wider > table.columns.length ? [{ path: [...path, 'columns'], at: table.columns.length, remove: 0, insert: columns.slice(table.columns.length) }] : []),
    ...(wider > width ? table.rows.flatMap(({ props }, r) => setRow(document, path, r, { columnsAfter: (props.columnsAfter ?? 0) + wider - width })) : []),
    { path: [...path, 'rows'], at, remove: 0, insert: rows },
  ];
}

// Makes one of the selected table and the one that follows it with nothing but empty paragraphs between them.
export function joinTables(document: WordDocument, selection: TextSelection): TextEdit {
  const cells = selectedCells(document, selection);
  if (!cells) return nothing(selection);
  const { path, table } = cells, holder = path.slice(0, -1), text = textOf(document, holder), starts = blockStarts(text), first = starts.indexOf(path.at(-1) as number);
  const next = text.blocks.findIndex((block, i) => i > first && !(isParagraph(block) && !block.content.length && block.props.section === undefined)), other = text.blocks[next];
  if (other?.type !== 'table') return nothing(selection);
  const joined = chain(document, selection,
    () => ({ ops: takeRows(document, path, table, table.rows.length, other as Table), selection }),
    (document, selection) => {
      const ops = edited(holder, [{ at: starts[first + 1]!, delete: starts[next + 1]! - starts[first + 1]! }]);
      return whole(document, { ops, selection: mapSelection(selection, ops) });
    });
  return { ...joined, untracked: true };
}
