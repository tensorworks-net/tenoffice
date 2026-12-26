// Rows and columns of tables: more of them, fewer, in another order. A cell that is cut by what goes in or out covers more or
// less than before.
import type { Op } from '../../../core/document/op.ts';
import { omit, type TextEdit, type TextSelection } from '../../../core/text/edit/index.ts';
import type { RowProps, Table, TableCell, TableRow, WordDocument } from '../../model.ts';
import { cellPath, type SelectedCells } from '../cells.ts';
import { deleteTable } from './insert.ts';
import { cellLike, inCell, rowLook, setCell, setRow, spanPatch, widthBetween, widthPatch, withCells } from './parts.ts';

// ---- rows ----

export function insertRows(document: WordDocument, selection: TextSelection, where: 'above' | 'below' = 'below', count?: number): TextEdit {
  return withCells(document, selection, ({ path, table, grid, rect }) => {
    const at = where === 'above' ? rect.top : rect.bottom, model = where === 'above' ? rect.top : rect.bottom - 1;
    const row = rowBetween(table, grid, model, at), first = row.cells.findIndex(({ props }) => !props.merge);
    const insert = Array<TableRow>(count ?? rect.bottom - rect.top).fill(row);
    return { ops: [{ path: [...path, 'rows'], at, remove: 0, insert }], selection: inCell(path, at, Math.max(0, first)) };
  });
}

// A row like another one, to go in before the row `at`. A cell that comes from above and goes on there goes through it.
export function rowBetween(table: Table, grid: SelectedCells['grid'], model: number, at: number): TableRow {
  const { props, cells } = table.rows[model]!, through = new Set((grid[at] ?? []).filter(({ rows }) => rows === 0).map(({ column }) => column));
  const { header, ...look } = rowLook(props);
  return {
    props: { ...look, ...(header && at <= model && { header }) },
    cells: cells.map((cell, i) => cellLike(cell, through.has(grid[model]![i]!.column) ? { merge: 'continue' } : {})),
  };
}

export function deleteRows(document: WordDocument, selection: TextSelection): TextEdit {
  return withCells(document, selection, ({ path, table, grid, rect: { top, bottom } }) => {
    if (top === 0 && bottom >= table.rows.length) return deleteTable(document, selection);
    const ops: Op[] = [];
    // A cell that begins in these rows and goes on below them begins there instead, with what is in it.
    for (const [cell, { column, rows }] of (grid[bottom] ?? []).entries()) {
      if (rows) continue;
      let start = bottom - 1;
      const index = (row: number): number => grid[row]!.findIndex((other) => other.column === column);
      while (start > 0 && grid[start]![index(start)]!.rows === 0) start--;
      if (start < top) continue;
      const goesOn = grid[bottom + 1]?.some((other) => other.column === column && other.rows === 0);
      const { props, content } = table.rows[start]!.cells[index(start)]!;
      ops.push({ path: cellPath({ table: path, row: top, cell }), set: { props: { ...omit(props, 'merge'), ...(goesOn && { merge: 'start' }) }, content } satisfies TableCell });
    }
    const row = bottom < table.rows.length ? top : top - 1;
    return { ops: [{ path: [...path, 'rows'], at: top, remove: bottom - top, insert: [] }, ...ops], selection: inCell(path, row, 0) };
  });
}

// Puts the selected rows before another one. `to` counts as they are now.
export function moveRows(document: WordDocument, selection: TextSelection, to: number): TextEdit {
  return withCells(document, selection, ({ path, table, grid, rect: { top, bottom } }) => {
    const cut = (row: number): boolean => grid[row]?.some(({ rows }) => rows === 0) ?? false;
    if ((to >= top && to <= bottom) || to < 0 || to > table.rows.length || cut(top) || cut(bottom) || cut(to)) return [];
    const count = bottom - top;
    return [{ path: [...path, 'rows'], move: top, count, to: to > top ? to - count : to }];
  });
}

// ---- columns ----

export function insertColumns(document: WordDocument, selection: TextSelection, where: 'before' | 'after' = 'after', count?: number): TextEdit {
  return withCells(document, selection, ({ path, table, grid, rect }) => {
    const { left, right, top } = rect, at = where === 'before' ? left : right, model = where === 'before' ? left : right - 1;
    const widths = Array<number>(count ?? right - left).fill(table.columns[model] ?? 36), more = widths.length;
    const ops: Op[] = [];
    let caret = 0;
    for (const [r, row] of table.rows.entries()) {
      const places = grid[r]!, { columnsBefore = 0, columnsAfter = 0 } = row.props;
      const end = places.length ? places.at(-1)!.column + places.at(-1)!.span : columnsBefore;
      const cut = places.findIndex(({ column, span }) => column < at && at < column + span);
      if (cut >= 0) {
        const { column, span } = places[cut]!, { width } = row.cells[cut]!.props;
        ops.push(...setCell(document, path, r, cut, { span: span + more, ...(typeof width === 'number' && { width: widthBetween(table, column, column + span) + sum(widths) }) }));
      } else if (at < columnsBefore) ops.push(...setRow(document, path, r, { columnsBefore: columnsBefore + more }));
      else if (at > end) {
        if (columnsAfter) ops.push(...setRow(document, path, r, { columnsAfter: columnsAfter + more }));
      } else {
        const index = places.filter(({ column }) => column < at).length, like = row.cells[where === 'before' ? index : index - 1] ?? row.cells[index] ?? row.cells[index - 1];
        if (r === top) caret = index;
        if (like) ops.push({ path: [...path, 'rows', r, 'cells'], at: index, remove: 0, insert: widths.map((width) => cellLike({ ...like, props: omit(like.props, 'span') }, typeof like.props.width === 'number' ? { width } : {})) });
      }
    }
    return { ops: [{ path: [...path, 'columns'], at, remove: 0, insert: widths }, ...ops], selection: inCell(path, top, caret) };
  });
}

const sum = (widths: readonly number[]): number => widths.reduce((all, width) => all + width, 0);

export function deleteColumns(document: WordDocument, selection: TextSelection): TextEdit {
  return withCells(document, selection, ({ path, table, grid, width, rect: { left, right, top } }) => {
    if (left === 0 && right >= width) return deleteTable(document, selection);
    const ops: Op[] = [], emptied: number[] = [];
    for (const [r, row] of table.rows.entries()) {
      const places = grid[r]!, { columnsBefore = 0, columnsAfter = 0 } = row.props, end = places.length ? places.at(-1)!.column + places.at(-1)!.span : columnsBefore;
      const change: { -readonly [K in 'columnsBefore' | 'columnsAfter']?: RowProps[K] | null } = {};
      const fewerBefore = overlap(0, columnsBefore, left, right), fewerAfter = overlap(end, end + columnsAfter, left, right);
      if (fewerBefore) change.columnsBefore = columnsBefore - fewerBefore || null;
      if (fewerAfter) change.columnsAfter = columnsAfter - fewerAfter || null;
      ops.push(...setRow(document, path, r, change));
      let from = -1, gone = 0;
      for (const [cell, { column, span }] of places.entries()) {
        const less = overlap(column, column + span, left, right);
        if (less === span) {
          if (from < 0) from = cell;
          gone++;
        } else if (less) {
          const whole = widthPatch(table, row.cells[cell]!.props, column, column + span) as { width?: number };
          ops.push(...setCell(document, path, r, cell, {
            ...spanPatch(span - less), ...(whole.width !== undefined && { width: whole.width - widthBetween(table, Math.max(column, left), Math.min(column + span, right)) }),
          }));
        }
      }
      if (gone && gone === places.length) emptied.push(r);
      else if (gone) ops.push({ path: [...path, 'rows', r, 'cells'], at: from, remove: gone, insert: [] });
    }
    if (emptied.length === table.rows.length) return deleteTable(document, selection);
    for (const row of emptied.reverse()) ops.push({ path: [...path, 'rows'], at: row, remove: 1, insert: [] });
    // The caret goes into what comes before the columns, or what is first now. Its row may be gone, and may have been the last.
    const row = Math.min(top - emptied.filter((r) => r < top).length, table.rows.length - emptied.length - 1), old = table.rows.findIndex((_, r) => !emptied.includes(r) && r - emptied.filter((e) => e < r).length === row);
    const rest = (grid[old] ?? []).filter(({ column, span }) => overlap(column, column + span, left, right) < span), index = Math.min(rest.length - 1, rest.filter(({ column, span }) => column + span <= left).length);
    return { ops: [...(left < table.columns.length ? [{ path: [...path, 'columns'], at: left, remove: Math.min(right, table.columns.length) - left, insert: [] }] : []), ...ops], selection: inCell(path, row, Math.max(0, index)) };
  });
}

const overlap = (from: number, to: number, left: number, right: number): number => Math.max(0, Math.min(to, right) - Math.max(from, left));

// Puts the selected columns before another one, if no cell is cut by that. `to` counts as they are now.
export function moveColumns(document: WordDocument, selection: TextSelection, to: number): TextEdit {
  return withCells(document, selection, ({ path, table, grid, width, rect: { left, right } }) => {
    if ((to >= left && to <= right) || to < 0 || to > width || table.columns.length < width) return [];
    const count = right - left, ops: Op[] = [{ path: [...path, 'columns'], move: left, count, to: to > left ? to - count : to }];
    for (const [r, places] of grid.entries()) {
      const edges = new Set(places.flatMap(({ column, span }) => [column, column + span]));
      if (![left, right, to].every((edge) => edges.has(edge))) return [];
      const index = (column: number): number => places.filter((place) => place.column < column).length;
      const from = index(left), cells = index(right) - from, there = index(to);
      ops.push({ path: [...path, 'rows', r, 'cells'], move: from, count: cells, to: there > from ? there - cells : there });
    }
    return ops;
  });
}
