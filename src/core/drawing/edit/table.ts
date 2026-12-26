// Tables: rows, columns, cells that are merged, borders. A merged cell is the first one of its block, which says how many
// rows and columns it covers; the others are still there, marked as covered. Every row has a cell for every column.
//
// What is selected is a block of cells, from one to another. Both are places, so they go on pointing at the same cells when
// someone puts a row before them.
import type { CellBorders, DrawingTable, DrawingTableCell, DrawingTableRow, Fill, Line, TableFrame, TextBody } from '../model.ts';
import { get, type Edit, type Path } from '../../document/op.ts';
import { toDelta, type DeltaItem, type Patch } from '../../text/delta.ts';
import { EMPTY_TEXT, isParagraph, plainText, textLength, type RichText } from '../../text/text.ts';
import { Draft } from './draft.ts';
import { newNumber } from './ids.ts';
import type { Place } from './places.ts';
import { wholeUnits } from './transform.ts';

export interface CellSelection {
  readonly anchor: Place;                  // …, 'table', 'rows', 2, 'cells', 0]
  readonly focus: Place;
}

export interface CellBlock {
  readonly top: number;
  readonly left: number;
  readonly bottom: number;                 // the last row and column in it
  readonly right: number;
}

type Command<A extends readonly unknown[]> = <D>(document: D, selection: CellSelection, ...rest: A) => Edit<CellSelection>;

// ---- which cells ----

export const cellPath = (frame: Path, row: number, column: number): Path => [...frame, 'table', 'rows', row, 'cells', column];
export const selectCells = (frame: Path, { top, left, bottom, right }: CellBlock): CellSelection => ({ anchor: { path: cellPath(frame, top, left) }, focus: { path: cellPath(frame, bottom, right) } });

const TAIL = 5;                            // 'table', 'rows', row, 'cells', column

function tableOf(document: unknown, { anchor }: CellSelection): { readonly frame: Path; readonly table: DrawingTable } | undefined {
  const frame = anchor.path.slice(0, -TAIL), found = get(document, frame) as TableFrame | undefined;
  return found?.type === 'table' ? { frame, table: found.table } : undefined;
}

// The block that is selected. It grows until no merged cell is only partly in it.
export function blockOf(document: unknown, selection: CellSelection): CellBlock | undefined {
  const table = tableOf(document, selection)?.table;
  if (!table) return undefined;
  const [[a, b], [c, d]] = [selection.anchor, selection.focus].map(({ path }) => [path.at(-3) as number, path.at(-1) as number]) as [[number, number], [number, number]];
  const clamp = (value: number, count: number): number => Math.max(0, Math.min(count - 1, value));
  const [rows, columns] = [table.rows.length, table.columns.length];
  return grown(table, { top: clamp(Math.min(a, c), rows), left: clamp(Math.min(b, d), columns), bottom: clamp(Math.max(a, c), rows), right: clamp(Math.max(b, d), columns) });
}

function grown(table: DrawingTable, block: CellBlock): CellBlock {
  for (let { top, left, bottom, right } = block; ; ) {
    const before = [top, left, bottom, right].join();
    for (const merged of mergedIn(table)) {
      if (merged.top > bottom || merged.bottom < top || merged.left > right || merged.right < left) continue;
      top = Math.min(top, merged.top);
      left = Math.min(left, merged.left);
      bottom = Math.max(bottom, merged.bottom);
      right = Math.max(right, merged.right);
    }
    if (before === [top, left, bottom, right].join()) return { top, left, bottom, right };
  }
}

// The blocks of all merged cells.
export function* mergedIn({ rows, columns }: DrawingTable): Generator<CellBlock> {
  for (const [top, { cells }] of rows.entries()) {
    for (const [left, { rowSpan = 1, columnSpan = 1, merged }] of cells.entries()) {
      if (!merged && (rowSpan > 1 || columnSpan > 1)) yield { top, left, bottom: Math.min(rows.length, top + rowSpan) - 1, right: Math.min(columns.length, left + columnSpan) - 1 };
    }
  }
}

// The merged cell that a cell is part of, or the cell itself.
export const cellAround = (table: DrawingTable, row: number, column: number): CellBlock =>
  [...mergedIn(table)].find(({ top, left, bottom, right }) => row >= top && row <= bottom && column >= left && column <= right) ?? { top: row, left: column, bottom: row, right: column };

const width = ({ left, right }: CellBlock): number => right - left + 1;
const height = ({ top, bottom }: CellBlock): number => bottom - top + 1;

// ---- commands on the table as a whole ----

// Runs a change on the table a selection is in. The frame stays as large as the rows and columns together.
function change(document: unknown, selection: CellSelection, work: (draft: Draft<unknown>, at: { readonly frame: Path; readonly table: DrawingTable; readonly block: CellBlock }) => CellSelection | void): Edit<CellSelection> {
  const draft = new Draft<unknown>(document), frame = tableOf(document, selection)?.frame;
  if (frame) repairTable(draft, frame); // others may have changed it at the same time, and nobody has put it right yet
  const found = tableOf(draft.document, selection), block = blockOf(draft.document, selection);
  if (!found || !block) return { ops: [], selection };
  const next = work(draft, { ...found, block });
  const now = draft.get<TableFrame>(found.frame);
  if (now?.frame) {
    const sum = (sizes: readonly number[]): number => sizes.reduce((total, size) => total + size, 0);
    const grownBy = (of: DrawingTable): { width: number; height: number } => ({ width: sum(of.columns.map((column) => column.width)), height: sum(of.rows.map((row) => row.height)) });
    const before = grownBy(found.table), after = grownBy(now.table);
    // Rows may be higher than they say, for their text, so the frame changes by as much and is not set to the sum.
    if (after.width !== before.width) draft.set([...found.frame, 'frame', 'width'], wholeUnits(Math.max(0, now.frame.width + after.width - before.width)));
    if (after.height !== before.height) draft.set([...found.frame, 'frame', 'height'], wholeUnits(Math.max(0, now.frame.height + after.height - before.height)));
  }
  return { ops: draft.ops, selection: next ?? selection };
}

// ---- rows and columns ----

// As many as are selected, looking like the one beside them. Where they come in the middle of a merged cell, it grows.
export const insertRows: Command<[where?: 'above' | 'below']> = (document, selection, where = 'below') => change(document, selection, (draft, { frame, table, block }) => {
  const model = where === 'above' ? block.top : block.bottom, at = where === 'above' ? model : model + 1, count = height(block);
  const across = [...mergedIn(table)].filter(({ top, bottom }) => top < at && bottom >= at);
  const rows = Array.from({ length: count }, (): DrawingTableRow => ({
    id: newNumber(), height: table.rows[model]!.height,
    cells: table.rows[model]!.cells.map((cell, column) => {
      const over = across.find(({ left, right }) => column >= left && column <= right);
      if (over) return { ...emptied(cell), merged: column > over.left ? 'both' as const : 'down' as const };
      const wide = cellAround(table, model, column); // merged sideways in the model, so in the new row too
      return { ...emptied(cell), ...(height(wide) === 1 && width(wide) > 1 && (column === wide.left ? { columnSpan: width(wide) } : { merged: 'across' as const })) };
    }),
  }));
  draft.insert([...frame, 'table', 'rows'], at, rows);
  for (const { top, left, bottom } of across) draft.set([...cellPath(frame, top, left), 'rowSpan'], bottom - top + 1 + count);
  return selectCells(frame, { ...block, top: at, bottom: at + count - 1 });
});

// Before or after as one reads: in a table that goes from right to left, what is on the right comes before.
export const insertColumns: Command<[where?: 'before' | 'after']> = (document, selection, where = 'after') => change(document, selection, (draft, { frame, table, block }) => {
  const model = where === 'before' ? block.left : block.right, at = where === 'before' ? model : model + 1, count = width(block);
  const across = [...mergedIn(table)].filter(({ left, right }) => left < at && right >= at);
  draft.insert([...frame, 'table', 'columns'], at, Array.from({ length: count }, () => ({ id: newNumber(), width: table.columns[model]!.width })));
  for (const [row, { cells }] of table.rows.entries()) {
    const over = across.find(({ top, bottom }) => row >= top && row <= bottom), high = cellAround(table, row, model);
    const cell: DrawingTableCell = {
      ...emptied(cells[model] ?? { text: EMPTY_TEXT }),
      ...(over ? { merged: row > over.top ? 'both' as const : 'across' as const } : width(high) === 1 && height(high) > 1 && (row === high.top ? { rowSpan: height(high) } : { merged: 'down' as const })),
    };
    draft.insert([...frame, 'table', 'rows', row, 'cells'], at, Array.from({ length: count }, () => cell));
  }
  for (const { top, left, right } of across) draft.set([...cellPath(frame, top, left), 'columnSpan'], right - left + 1 + count);
  return selectCells(frame, { ...block, left: at, right: at + count - 1 });
});

// Without text and without being merged, but looking the same.
function emptied({ text, rowSpan: _, columnSpan: __, merged: ___, extra: ____, ...look }: DrawingTableCell): DrawingTableCell {
  const first = text.blocks.find(isParagraph);
  return { ...look, text: first ? { blocks: [{ type: 'paragraph', props: first.props, content: [], ...markOf(first) }] } : EMPTY_TEXT };
}
const markOf = ({ content, mark }: Extract<RichText['blocks'][number], { type: 'paragraph' }>): { mark?: object } => {
  const { link: _, ...props } = content[0]?.props ?? mark ?? {};
  return Object.keys(props).length ? { mark: props } : {};
};

// Whether deleting would leave nothing: then it is the table that should go.
export const isWhole = (document: unknown, selection: CellSelection, of: 'rows' | 'columns'): boolean => {
  const table = tableOf(document, selection)?.table, block = blockOf(document, selection);
  return !table || !block || (of === 'rows' ? height(block) >= table.rows.length : width(block) >= table.columns.length);
};

// A merged cell of which some rows are left shrinks to those, and keeps its text.
export const deleteRows: Command<[]> = (document, selection) => change(document, selection, (draft, { frame, table }) => {
  const { top, bottom } = rowsOf(selection), count = bottom - top + 1;
  if (count >= table.rows.length) return undefined;
  for (const merged of mergedIn(table)) {
    const gone = Math.min(bottom, merged.bottom) - Math.max(top, merged.top) + 1, left = height(merged) - gone;
    if (gone <= 0 || left <= 0) continue;
    if (merged.top < top) draft.set([...cellPath(frame, merged.top, merged.left), 'rowSpan'], left > 1 ? left : undefined);
    else becomeFirst(draft, frame, table, merged, bottom + 1, merged.left, left, width(merged));
  }
  draft.remove([...frame, 'table', 'rows'], top, count);
  const row = Math.min(top, table.rows.length - count - 1), column = selection.focus.path.at(-1) as number;
  return selectCells(frame, { top: row, left: column, bottom: row, right: column });
});

export const deleteColumns: Command<[]> = (document, selection) => change(document, selection, (draft, { frame, table }) => {
  const { left, right } = columnsOf(selection), count = right - left + 1;
  if (count >= table.columns.length) return undefined;
  for (const merged of mergedIn(table)) {
    const gone = Math.min(right, merged.right) - Math.max(left, merged.left) + 1, rest = width(merged) - gone;
    if (gone <= 0 || rest <= 0) continue;
    if (merged.left < left) draft.set([...cellPath(frame, merged.top, merged.left), 'columnSpan'], rest > 1 ? rest : undefined);
    else becomeFirst(draft, frame, table, merged, merged.top, right + 1, height(merged), rest);
  }
  for (const row of table.rows.keys()) draft.remove([...frame, 'table', 'rows', row, 'cells'], left, count);
  draft.remove([...frame, 'table', 'columns'], left, count);
  const column = Math.min(left, table.columns.length - count - 1), row = selection.focus.path.at(-3) as number;
  return selectCells(frame, { top: row, left: column, bottom: row, right: column });
});

// Only the rows and columns that were chosen, not those that a merged cell reaches into.
const rowsOf = ({ anchor, focus }: CellSelection): { top: number; bottom: number } => ordered(anchor.path.at(-3) as number, focus.path.at(-3) as number, 'top', 'bottom');
const columnsOf = ({ anchor, focus }: CellSelection): { left: number; right: number } => ordered(anchor.path.at(-1) as number, focus.path.at(-1) as number, 'left', 'right');
const ordered = <A extends string, B extends string>(a: number, b: number, first: A, last: B) => ({ [first]: Math.min(a, b), [last]: Math.max(a, b) }) as Record<A | B, number>;

// The first cell of a merged block goes; another takes its place with its text and look, and the rest are now covered by that.
function becomeFirst(draft: Draft<unknown>, frame: Path, table: DrawingTable, block: CellBlock, row: number, column: number, rows: number, columns: number): void {
  const { rowSpan: _, columnSpan: __, ...first } = table.rows[block.top]!.cells[block.left]!;
  draft.set(cellPath(frame, row, column), { ...first, ...(rows > 1 && { rowSpan: rows }), ...(columns > 1 && { columnSpan: columns }) });
  for (let r = row; r <= block.bottom; r++) {
    for (let c = column; c <= block.right; c++) if (r !== row || c !== column) draft.set([...cellPath(frame, r, c), 'merged'], coveredAs(r - row, c - column));
  }
}

const coveredAs = (rowsDown: number, columnsAcross: number): DrawingTableCell['merged'] => (rowsDown ? (columnsAcross ? 'both' : 'down') : columnsAcross ? 'across' : undefined);

// Moves whole rows or columns, before the one that is at `to` now. None may cut a merged cell.
export const moveRows: Command<[to: number]> = (document, selection, before) => change(document, selection, (draft, { frame, table, block }) => {
  const count = height(block), to = Math.max(0, Math.min(table.rows.length, before));
  if (!movable([...mergedIn(table)].map(({ top, bottom }) => [top, bottom]), block.top, block.bottom, to)) return undefined;
  const target = to > block.top ? to - count : to;
  draft.move([...frame, 'table', 'rows'], block.top, count, target);
  return selectCells(frame, { ...block, top: target, bottom: target + count - 1 });
});

export const moveColumns: Command<[to: number]> = (document, selection, before) => change(document, selection, (draft, { frame, table, block }) => {
  const count = width(block), to = Math.max(0, Math.min(table.columns.length, before));
  if (!movable([...mergedIn(table)].map(({ left, right }) => [left, right]), block.left, block.right, to)) return undefined;
  const target = to > block.left ? to - count : to;
  for (const row of table.rows.keys()) draft.move([...frame, 'table', 'rows', row, 'cells'], block.left, count, target);
  draft.move([...frame, 'table', 'columns'], block.left, count, target);
  return selectCells(frame, { ...block, left: target, right: target + count - 1 });
});

const movable = (merged: readonly (readonly [number, number])[], from: number, last: number, to: number): boolean =>
  (to < from || to > last + 1) && merged.every(([first, end]) => (to <= first || to > end) && (last < first || from > end || (from <= first && last >= end)));

// ---- merging and splitting ----

// The texts come together in the first cell, a paragraph for each that says something.
export const mergeCells: Command<[]> = (document, selection) => change(document, selection, (draft, { frame, table, block }) => {
  if (height(block) === 1 && width(block) === 1) return undefined;
  const cells = table.rows.slice(block.top, block.bottom + 1).flatMap(({ cells: row }) => row.slice(block.left, block.right + 1));
  const [first, ...others] = cells.filter(({ merged }) => !merged).map(({ text }) => ({ text, says: plainText(text, () => '\ufffc') !== '' }));
  const added = others.filter(({ says }) => says).flatMap(({ text }) => toDelta(text));
  for (let row = block.top; row <= block.bottom; row++) {
    for (let column = block.left; column <= block.right; column++) {
      const at = cellPath(frame, row, column), covered = coveredAs(row - block.top, column - block.left);
      if (covered) draft.patch(at, { merged: covered, rowSpan: undefined, columnSpan: undefined, text: EMPTY_TEXT });
      else draft.patch(at, { rowSpan: height(block) > 1 ? height(block) : undefined, columnSpan: width(block) > 1 ? width(block) : undefined });
    }
  }
  // Written behind what the first says, so that what someone is typing there stays.
  if (first && added.length) draft.add({ path: [...cellPath(frame, block.top, block.left), 'text'], delta: [{ [first.says ? 'retain' : 'delete']: textLength(first.text) } as DeltaItem, ...added] });
  return selectCells(frame, { ...block, bottom: block.top, right: block.left });
});

// Undoes merging. The text stays in the first cell.
export const unmergeCells: Command<[]> = (document, selection) => change(document, selection, (draft, { frame, table, block }) => {
  for (const merged of mergedIn(table)) {
    if (merged.top > block.bottom || merged.bottom < block.top || merged.left > block.right || merged.right < block.left) continue;
    free(draft, frame, merged);
  }
});

function free(draft: Draft<unknown>, frame: Path, { top, left, bottom, right }: CellBlock): void {
  for (let row = top; row <= bottom; row++) for (let column = left; column <= right; column++) draft.patch(cellPath(frame, row, column), { merged: undefined, rowSpan: undefined, columnSpan: undefined });
}

// Divides one cell. Rows and columns it already covers are used; where more are needed they come out of its last one, and
// the cells beside it that share them are merged, so that nothing around it changes.
export const splitCell: Command<[rows: number, columns: number]> = (document, selection, rows, columns) => change(document, selection, (draft, { frame, table, block }) => {
  const cell = cellAround(table, block.top, block.left);
  if (rows * columns < 2) return undefined;
  const lines = divided(height(cell), rows), stripes = divided(width(cell), columns);
  free(draft, frame, cell);
  const moreRows = Math.max(0, rows - height(cell)), moreColumns = Math.max(0, columns - width(cell));
  if (moreRows) widen(draft, frame, 'rows', cell, moreRows);
  if (moreColumns) widen(draft, frame, 'columns', { ...cell, bottom: cell.bottom + moreRows }, moreColumns);
  let top = cell.top;
  for (const high of lines) {
    let left = cell.left;
    for (const wide of stripes) {
      cover(draft, frame, { top, left, bottom: top + high - 1, right: left + wide - 1 });
      left += wide;
    }
    top += high;
  }
  return selectCells(frame, { top: cell.top, left: cell.left, bottom: cell.top + lines.reduce((a, b) => a + b, 0) - 1, right: cell.left + stripes.reduce((a, b) => a + b, 0) - 1 });
});

// How many rows each part gets when `parts` share `size` of them: as even as can be, and at least one.
const divided = (size: number, parts: number): number[] => {
  const total = Math.max(size, parts);
  return Array.from({ length: parts }, (_, i) => Math.floor(((i + 1) * total) / parts) - Math.floor((i * total) / parts));
};

// Marks a block of cells that are not merged as one cell.
function cover(draft: Draft<unknown>, frame: Path, { top, left, bottom, right }: CellBlock): void {
  for (let row = top; row <= bottom; row++) {
    for (let column = left; column <= right; column++) {
      const merged = coveredAs(row - top, column - left);
      draft.patch(cellPath(frame, row, column), merged ? { merged } : { rowSpan: bottom > top ? bottom - top + 1 : undefined, columnSpan: right > left ? right - left + 1 : undefined });
    }
  }
}

// More rows or columns out of the last one of a cell, into which all cells beside it reach.
function widen(draft: Draft<unknown>, frame: Path, what: 'rows' | 'columns', cell: CellBlock, more: number): void {
  const table = draft.get<TableFrame>(frame)!.table, last = what === 'rows' ? cell.bottom : cell.right;
  const inside = (row: number, column: number): boolean => (what === 'rows' ? column >= cell.left && column <= cell.right : row >= cell.top && row <= cell.bottom);
  const others = what === 'rows'
    ? table.columns.map((_, column) => ({ row: last, column })) : table.rows.map((_, row) => ({ row, column: last }));
  const grow = new Map<string, CellBlock>();
  for (const { row, column } of others) if (!inside(row, column)) { const block = cellAround(table, row, column); grow.set(`${block.top},${block.left}`, block); }
  const of = (row: number, column: number): DrawingTableCell => {
    const model = table.rows[row]!.cells[column]!;
    if (inside(row, column)) return emptied(model);
    const block = cellAround(table, row, column);
    return { ...emptied(model), merged: what === 'rows' ? (column > block.left ? 'both' : 'down') : row > block.top ? 'both' : 'across' };
  };
  if (what === 'rows') {
    const { height: old } = table.rows[last]!, share = wholeUnits(old / (more + 1));
    draft.set([...frame, 'table', 'rows', last, 'height'], share);
    draft.insert([...frame, 'table', 'rows'], last + 1, Array.from({ length: more }, () => ({ id: newNumber(), height: share, cells: table.columns.map((_, column) => of(last, column)) })));
  } else {
    const { width: old } = table.columns[last]!, share = wholeUnits(old / (more + 1));
    draft.set([...frame, 'table', 'columns', last, 'width'], share);
    draft.insert([...frame, 'table', 'columns'], last + 1, Array.from({ length: more }, () => ({ id: newNumber(), width: share })));
    for (const row of table.rows.keys()) draft.insert([...frame, 'table', 'rows', row, 'cells'], last + 1, Array.from({ length: more }, () => of(row, last)));
  }
  for (const block of grow.values()) draft.set([...cellPath(frame, block.top, block.left), what === 'rows' ? 'rowSpan' : 'columnSpan'], (what === 'rows' ? height(block) : width(block)) + more);
}

// ---- sizes ----

// Drags the border after a column: the next one gives or takes, or the table grows if it is the last or `grow` is set.
export function resizeColumn<D>(document: D, selection: CellSelection, column: number, by: number, grow = false): Edit<CellSelection> {
  return change(document, selection, (draft, { frame, table: { columns } }) => {
    const own = columns[column], next = grow ? undefined : columns[column + 1];
    if (!own) return;
    const moved = Math.max(LEAST - own.width, next ? Math.min(by, next.width - LEAST) : by);
    draft.set([...frame, 'table', 'columns', column, 'width'], wholeUnits(own.width + moved));
    if (next) draft.set([...frame, 'table', 'columns', column + 1, 'width'], wholeUnits(next.width - moved));
  });
}
const LEAST = 7.2;

// `height`: as high as it is now, if its text makes it higher than it says.
export function resizeRow<D>(document: D, selection: CellSelection, row: number, by: number, height?: number): Edit<CellSelection> {
  return change(document, selection, (draft, { frame, table: { rows } }) => {
    if (rows[row]) draft.set([...frame, 'table', 'rows', row, 'height'], wholeUnits(Math.max(LEAST, (height ?? rows[row].height) + by)));
  });
}

export const setColumnWidth: Command<[points: number]> = (document, selection, points) => change(document, selection, (draft, { frame, block }) => {
  for (let column = block.left; column <= block.right; column++) draft.set([...frame, 'table', 'columns', column, 'width'], wholeUnits(points));
});
export const setRowHeight: Command<[points: number]> = (document, selection, points) => change(document, selection, (draft, { frame, block }) => {
  for (let row = block.top; row <= block.bottom; row++) draft.set([...frame, 'table', 'rows', row, 'height'], wholeUnits(points));
});

// The selected ones all the same, together as large as they were. `heights`: of all rows, if their texts make some higher than they say.
export const distributeColumns: Command<[]> = (document, selection) => change(document, selection, (draft, { frame, table, block }) => {
  const total = table.columns.slice(block.left, block.right + 1).reduce((sum, column) => sum + column.width, 0);
  for (let column = block.left; column <= block.right; column++) draft.set([...frame, 'table', 'columns', column, 'width'], wholeUnits(total / width(block)));
});
export const distributeRows: Command<[heights?: readonly number[]]> = (document, selection, heights) => change(document, selection, (draft, { frame, table, block }) => {
  const total = table.rows.slice(block.top, block.bottom + 1).reduce((sum, row, i) => sum + (heights?.[block.top + i] ?? row.height), 0);
  for (let row = block.top; row <= block.bottom; row++) draft.set([...frame, 'table', 'rows', row, 'height'], wholeUnits(total / height(block)));
});

// ---- looks ----

const eachCell = (selection: CellSelection, work: (draft: Draft<unknown>, path: Path, at: { row: number; column: number; block: CellBlock; table: DrawingTable }) => void) =>
  (draft: Draft<unknown>, { frame, table, block }: { frame: Path; table: DrawingTable; block: CellBlock }): void => {
    for (let row = block.top; row <= block.bottom; row++) for (let column = block.left; column <= block.right; column++) work(draft, cellPath(frame, row, column), { row, column, block, table });
  };

export const setCellFill: Command<[fill: Fill | null]> = (document, selection, fill) =>
  change(document, selection, eachCell(selection, (draft, path) => draft.set([...path, 'fill'], fill ?? undefined)));

// Margins, anchor and direction of the text.
export const setCellBody: Command<[body: Patch<TextBody>]> = (document, selection, body) =>
  change(document, selection, eachCell(selection, (draft, path) => {
    for (const [key, value] of Object.entries(body)) draft.set([...path, 'body', key], value ?? undefined);
  }));

export type BorderChoice = 'all' | 'outside' | 'inside' | 'insideHorizontal' | 'insideVertical' | 'top' | 'bottom' | 'left' | 'right' | 'diagonalDown' | 'diagonalUp';
const OPPOSITE = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const;
type Side = keyof typeof OPPOSITE;
const NEXT: Readonly<Record<Side, readonly [rows: number, columns: number]>> = { top: [-1, 0], bottom: [1, 0], left: [0, -1], right: [0, 1] };

// null takes the lines away that the cells have themselves; { fill: { type: 'none' } } shows none though the style has one.
// Two cells share a line, so both are told.
export const setCellBorders: Command<[which: BorderChoice, line: Line | null]> = (document, selection, which, line) =>
  change(document, selection, eachCell(selection, (draft, path, { row, column, block, table }) => {
    if (which === 'diagonalDown' || which === 'diagonalUp') return draft.set([...path, 'borders', which], line ?? undefined);
    const edge: Readonly<Record<Side, boolean>> = { top: row === block.top, bottom: row === block.bottom, left: column === block.left, right: column === block.right };
    for (const side of ['top', 'bottom', 'left', 'right'] as const) {
      const inner = side === 'top' || side === 'bottom' ? 'insideHorizontal' : 'insideVertical';
      const meant = which === 'all' || (edge[side] ? which === 'outside' || which === side : which === 'inside' || which === inner);
      if (!meant) continue;
      draft.set([...path, 'borders', side satisfies keyof CellBorders], line ?? undefined);
      const [down, across] = NEXT[side], frame = path.slice(0, -TAIL);
      if (edge[side] && table.rows[row + down]?.cells[column + across]) draft.set([...cellPath(frame, row + down, column + across), 'borders', OPPOSITE[side]], line ?? undefined);
    }
  }));

// What a table has that is to have none: PowerPoint's 'No Style, No Grid', without which files are taken to mean one with lines.
const NO_STYLE = '{2D5ABB26-0587-4C30-8999-92F81FD0307C}';

// The table's style, and which parts of it are used. A new style shows only where cells do not have looks of their own: `clear` takes those away.
export function setTableStyle<D>(document: D, place: Place, change: { readonly style?: string | null; readonly parts?: Patch<NonNullable<DrawingTable['parts']>> }, clear = false): Edit<Place> {
  const draft = new Draft<unknown>(document), table = draft.get<TableFrame>(place.path)?.table, at = [...place.path, 'table'];
  if (!table) return { ops: [], selection: place };
  if (change.style !== undefined) draft.set([...at, 'style'], change.style ?? NO_STYLE);
  for (const [part, on] of Object.entries(change.parts ?? {})) draft.set([...at, 'parts', part], on || undefined);
  if (clear) for (const [row, { cells }] of table.rows.entries()) for (const column of cells.keys()) draft.patch([...at, 'rows', row, 'cells', column], { fill: undefined, borders: undefined });
  return { ops: draft.ops, selection: place };
}

// ---- what combined edits leave behind ----

// Whether every row has a cell for every column, and merged cells cover what says that it is covered.
export function* faultsOf(table: DrawingTable): Generator<string> {
  if (!table.rows.length || !table.columns.length) yield 'has no rows or columns';
  const covered = new Map<string, DrawingTableCell['merged']>();
  for (const { top, left, bottom, right } of mergedIn(table)) {
    for (let row = top; row <= bottom; row++) {
      for (let column = left; column <= right; column++) {
        const key = `${row},${column}`;
        if (covered.has(key)) yield `cell ${key} is in two merged cells`;
        covered.set(key, coveredAs(row - top, column - left));
      }
    }
  }
  for (const [row, { cells }] of table.rows.entries()) {
    if (cells.length !== table.columns.length) yield `row ${row} has ${cells.length} cells for ${table.columns.length} columns`;
    for (const [column, { merged, rowSpan = 1, columnSpan = 1 }] of cells.entries()) {
      if (merged !== covered.get(`${row},${column}`)) yield `cell ${row},${column} is ${merged ?? 'not'} covered, but should be ${covered.get(`${row},${column}`) ?? 'free'}`;
      if (!merged && (row + rowSpan > table.rows.length || column + columnSpan > table.columns.length)) yield `cell ${row},${column} reaches out of the table`;
    }
  }
}

// Puts a table right: rows filled up or cut to the columns there are, and merged cells that make sense. The first that
// covers a cell keeps it; what then says it is covered and is not, is free.
export function repairTable(draft: Draft<unknown>, frame: Path): void {
  const read = (): DrawingTable => draft.get<TableFrame>(frame)!.table;
  if (faultsOf(read()).next().done) return;
  const { columns } = read();
  for (const [row, { cells }] of read().rows.entries()) {
    const at = [...frame, 'table', 'rows', row, 'cells'];
    if (cells.length > columns.length) draft.remove(at, columns.length, cells.length - columns.length);
    else draft.insert(at, cells.length, Array.from({ length: columns.length - cells.length }, () => ({ text: EMPTY_TEXT })));
  }
  const table = read(), taken = new Map<string, DrawingTableCell['merged']>();
  for (const [row, { cells }] of table.rows.entries()) {
    for (const [column, { merged, rowSpan = 1, columnSpan = 1 }] of cells.entries()) {
      if (merged || taken.has(`${row},${column}`)) continue;
      // As far as it reaches without going over another.
      let high = 1, wide = 1;
      const isFree = (r: number, c: number): boolean => r < table.rows.length && c < columns.length && !taken.has(`${r},${c}`) && table.rows[r]!.cells[c]!.merged !== undefined;
      while (wide < columnSpan && isFree(row, column + wide)) wide++;
      while (high < rowSpan && Array.from({ length: wide }, (_, i) => isFree(row + high, column + i)).every(Boolean)) high++;
      for (let r = row; r < row + high; r++) for (let c = column; c < column + wide; c++) taken.set(`${r},${c}`, coveredAs(r - row, c - column));
      draft.patch(cellPath(frame, row, column), { rowSpan: high > 1 ? high : rowSpan === 1 ? cells[column]!.rowSpan : undefined, columnSpan: wide > 1 ? wide : columnSpan === 1 ? cells[column]!.columnSpan : undefined });
    }
  }
  for (const [row, { cells }] of table.rows.entries()) {
    for (const [column, { merged }] of cells.entries()) {
      const wanted = taken.get(`${row},${column}`);
      if (merged === wanted) continue;
      draft.patch(cellPath(frame, row, column), { merged: wanted, rowSpan: undefined, columnSpan: undefined });
    }
  }
}
