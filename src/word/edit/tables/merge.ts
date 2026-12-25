// Merging cells and splitting them. Side by side, a merged cell spans columns; one above the other, the cells below stay in
// their rows and say that they are covered.
import { chain, type Op, type Path } from '../../../core/document/op.ts';
import { edited, endedItems, isCaret, isUnmarkedEnd, newMark, omit, type TextEdit, type TextSelection } from '../../../core/text/edit/index.ts';
import { textLength } from '../../../core/text/text.ts';
import type { CellProps, RowProps, Table, TableCell, TableRow, WordDocument } from '../../model.ts';
import { cellsIn, contentPath, isBlank, selectedCells, type SelectedCells } from '../cells.ts';
import { cellLike, emptyLike, inCell, rowLook, setCell, setRow, spanPatch, widthBetween, widthPatch, withCells, withSpan } from './parts.ts';

// One cell of all that are selected, with the text of all of them.
export function mergeCells(document: WordDocument, selection: TextSelection): TextEdit {
  return withCells(document, selection, ({ path, table, grid, rect, several }) => {
    const shown = [...cellsIn({ grid, rect })], first = shown[0];
    if (!several || shown.length < 2 || !first) return [];
    const { top, bottom, left, right } = rect, ops: Op[] = joinTexts(table, path, shown);
    for (let r = top; r < bottom; r++) {
      const row = table.rows[r]!, inside = [...cellsIn({ grid, rect: { ...rect, top: r, bottom: r + 1 } }, true)], from = inside[0];
      const { columnsBefore = 0, columnsAfter = 0 } = row.props, end = grid[r]!.length ? grid[r]!.at(-1)!.column + grid[r]!.at(-1)!.span : columnsBefore;
      // Where the row does not reach as far as the others, it does now.
      ops.push(...setRow(document, path, r, {
        ...(columnsBefore > left && { columnsBefore: left || null }), ...(end < right && columnsAfter && { columnsAfter: Math.max(0, columnsAfter - (right - end)) || null }),
      }));
      const merge = bottom - top > 1 ? (r === top ? 'start' : 'continue') : undefined;
      const span = spanPatch(right - left), cells: Path = [...path, 'rows', r, 'cells'];
      if (!from) {
        ops.push({ path: cells, at: columnsBefore > left ? 0 : grid[r]!.length, remove: 0, insert: [{ ...cellLike(table.rows[first.row]!.cells[first.cell]!), props: { ...withSpan({}, right - left), merge } }] });
        continue;
      }
      const cell = row.cells[from.cell]!;
      ops.push(...setCell(document, path, r, from.cell, { ...span, ...widthPatch(table, cell.props, left, right), merge: merge ?? null }));
      if (r > top && !isBlank(cell.content)) ops.push({ path: [...cells, from.cell, 'content'], set: emptyLike(cell.content) });
      if (inside.length > 1) ops.push({ path: cells, at: from.cell + 1, remove: inside.length - 1, insert: [] });
    }
    return { ops, selection: inCell(path, first.row, first.cell) };
  });
}

// The texts one after another in the first cell. Empty ones do not count.
function joinTexts(table: Table, path: Path, cells: readonly { readonly row: number; readonly cell: number }[]): Op[] {
  const [first, ...others] = cells.map(({ row, cell }) => table.rows[row]!.cells[cell]!.content);
  const insert = others.filter((text) => !isBlank(text)).flatMap(endedItems);
  const end = textLength(first!);
  return insert.length ? edited(contentPath({ table: path, ...cells[0]! }), isBlank(first!) ? [{ at: end, insert }, { at: 0, delete: end }] : [{ at: end, insert: isUnmarkedEnd(first!, end) ? [newMark(), ...insert] : insert }]) : [];
}

// Divides a cell into rows and columns. Several cells are made one before.
export function splitCell(document: WordDocument, selection: TextSelection, rows: number, columns: number): TextEdit {
  return chain(document, selection,
    (document, selection) => (isCaret(selection) || !selectedCells(document, selection)?.several ? { ops: [], selection } : mergeCells(document, selection)),
    (document, selection) => withCells(document, selection, (cells) => inRows(document, cells, rows)),
    (document, selection) => withCells(document, selection, (cells) => inColumns(document, cells, rows, columns)));
}

function inRows(document: WordDocument, { path, table, grid, rect }: SelectedCells, count: number): TextEdit | Op[] {
  const { top, bottom, left } = rect, have = bottom - top, ops: Op[] = [];
  const cellIn = (row: number): number => grid[row]!.findIndex(({ column }) => column === left);
  // How the rows that there are go to the parts.
  for (let i = 0; i < have; i++) {
    const part = Math.floor((i * count) / have), begins = i === 0 || Math.floor(((i - 1) * count) / have) !== part, goesOn = i + 1 < have && Math.floor(((i + 1) * count) / have) === part;
    ops.push(...setCell(document, path, top + i, cellIn(top + i), { merge: count >= have ? null : begins ? (goesOn ? 'start' : null) : 'continue' }));
  }
  const more = count - have, last = bottom - 1, row = table.rows[last]!;
  if (more > 0) {
    // New rows, through which all others go.
    const { height } = row.props, part: Partial<RowProps> = height ? { height: { ...height, points: height.points / (more + 1) } } : {};
    const { header: _, ...look } = rowLook(row.props);
    const cells = row.cells.map((cell, i): TableCell => (i === cellIn(last) ? cellLike(cell) : cellLike(cell, { merge: 'continue' })));
    ops.push(...setRow(document, path, last, part));
    for (const [i, { props }] of row.cells.entries()) if (i !== cellIn(last) && !props.merge) ops.push(...setCell(document, path, last, i, { merge: 'start' }));
    ops.push({ path: [...path, 'rows'], at: bottom, remove: 0, insert: Array<TableRow>(more).fill({ props: { ...look, ...part }, cells }) });
  }
  return { ops, selection: inCell(path, top, cellIn(top)) };
}

function inColumns(document: WordDocument, { path, table, grid, rect: { left, right, top } }: SelectedCells, rows: number, count: number): TextEdit | Op[] {
  if (count < 2) return [];
  // The new edges among the old: one that is as good as there already is taken as it is.
  const old: number[] = [0];
  for (let i = left; i < right; i++) old.push(old.at(-1)! + (table.columns[i] ?? 0));
  const all = old.at(-1)!, wanted = Array.from({ length: count + 1 }, (_, i) => (all * i) / count).map((edge) => old.find((one) => Math.abs(one - edge) < 0.5) ?? edge);
  const edges = [...new Set([...old, ...wanted])].sort((a, b) => a - b);
  // Where an edge of the old grid is in the new one.
  const place = (edge: number): number => (edge <= left ? edge : edge >= right ? edge + edges.length - old.length : left + edges.indexOf(old[edge - left]!));
  const ops: Op[] = edges.length > old.length ? [{ path: [...path, 'columns'], at: left, remove: right - left, insert: edges.slice(1).map((edge, i) => edge - edges[i]!) }] : [];
  let bottom = top;
  for (let part = 0; part < rows; part++) bottom += grid[bottom]?.find(({ column }) => column === left)?.rows || 1;
  for (const [r, places] of grid.entries()) {
    const { columnsBefore = 0, columnsAfter = 0 } = table.rows[r]!.props, end = places.at(-1) ? places.at(-1)!.column + places.at(-1)!.span : columnsBefore;
    ops.push(...setRow(document, path, r, { columnsBefore: place(columnsBefore) || null, columnsAfter: place(end + columnsAfter) - place(end) || null }));
    let split: { readonly cell: number; readonly props: CellProps } | undefined;
    for (const [cell, { column, span }] of places.entries()) {
      const { props } = table.rows[r]!.cells[cell]!;
      if (r >= top && r < bottom && column === left) {
        split = { cell, props };
        ops.push(...setCell(document, path, r, cell, { ...spanPatch(edges.indexOf(wanted[1]!)), ...(typeof props.width === 'number' && { width: wanted[1]! }) }));
      } else ops.push(...setCell(document, path, r, cell, spanPatch(place(column + span) - place(column))));
    }
    if (!split) continue;
    const model = table.rows[r]!.cells[split.cell]!, { merge } = split.props;
    const insert = wanted.slice(1, -1).map((edge, i): TableCell => cellLike({ ...model, props: withSpan(model.props, edges.indexOf(wanted[i + 2]!) - edges.indexOf(edge), wanted[i + 2]! - edge) }, merge && { merge }));
    ops.push({ path: [...path, 'rows', r, 'cells'], at: split.cell + 1, remove: 0, insert });
  }
  return { ops, selection: inCell(path, top, grid[top]!.findIndex(({ column }) => column === left)) };
}

// Takes merged cells apart into those of the grid. The text stays in the first.
export function unmergeCells(document: WordDocument, selection: TextSelection): TextEdit {
  return withCells(document, selection, ({ path, table, grid, rect }) => {
    const ops: Op[] = [];
    for (const { row, cell, column, span } of [...cellsIn({ grid, rect }, true)].reverse()) {
      const { props } = table.rows[row]!.cells[cell]!, single = (at: number): Partial<CellProps> => (typeof props.width === 'number' ? { width: widthBetween(table, at, at + 1) } : {});
      if (span > 1) {
        const like: TableCell = { ...table.rows[row]!.cells[cell]!, props: omit(props, 'span') };
        ops.push({ path: [...path, 'rows', row, 'cells'], at: cell + 1, remove: 0, insert: Array.from({ length: span - 1 }, (_, i) => cellLike(like, single(column + i + 1))) });
      }
      ops.push(...setCell(document, path, row, cell, { merge: null, span: null, ...single(column) }));
    }
    return ops;
  });
}

