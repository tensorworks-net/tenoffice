// What tables look like: properties of the whole, of rows and of cells, borders, widths and heights.
import type { Op, Path } from '../../../core/document/op.ts';
import { get } from '../../../core/document/op.ts';
import { setProps } from '../../../core/document/patch.ts';
import type { Patch } from '../../../core/text/delta.ts';
import type { TextEdit, TextSelection } from '../../../core/text/edit/index.ts';
import type { BorderLine } from '../../../core/text/properties.ts';
import type { CellProps, RowProps, Table, TableBorders, TableProps, WordDocument } from '../../model.ts';
import { gridCells } from '../../layout/grid.ts';
import { resolveTable } from '../../resolve/table.ts';
import { cellPath, cellsIn, gridWidth, type SelectedCells } from '../cells.ts';
import { placeAt } from '../context.ts';
import { setCell, setRow, widthBetween, withCells } from './parts.ts';
import { roomAt } from './insert.ts';

export const setTableProps = (document: WordDocument, selection: TextSelection, change: Patch<TableProps>): TextEdit =>
  withCells(document, selection, ({ path }) => setProps<TableProps>(document, [...path, 'props'], change));

export const setRowProps = (document: WordDocument, selection: TextSelection, change: Patch<RowProps>): TextEdit =>
  withCells(document, selection, ({ path, rect: { top, bottom } }) => range(top, bottom).flatMap((row) => setRow(document, path, row, change)));

// Shading, margins, alignment, direction of the selected cells, with those they cover.
export const setCellProps = (document: WordDocument, selection: TextSelection, change: Patch<Omit<CellProps, 'span' | 'merge' | 'width' | 'borders'>>): TextEdit =>
  withCells(document, selection, (cells) => [...cellsIn(cells, true)].flatMap(({ row, cell }) => setCell(document, cells.path, row, cell, change)));

const range = (from: number, to: number): number[] => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);

// What the cell at the selection and its table look like, with all that comes from the style.
export function tableAt(document: WordDocument, selection: TextSelection): { readonly table: TableProps; readonly row: RowProps; readonly cell: CellProps } | undefined {
  let found: ReturnType<typeof tableAt>;
  withCells(document, selection, ({ path, table, grid, rect }) => {
    const [first] = cellsIn({ grid, rect }), resolved = resolveTable(document, table, placeAt(document, path));
    const row = first && resolved.rows[first.row];
    if (row) found = { table: resolved.props, row: row.props, cell: row.cells[first.cell]!.props };
    return [];
  });
  return found;
}

// ---- borders ----

type Side = keyof TableBorders;
const SIDES = {
  all: ['top', 'bottom', 'start', 'end', 'insideHorizontal', 'insideVertical'],
  outside: ['top', 'bottom', 'start', 'end'],
  inside: ['insideHorizontal', 'insideVertical'],
  top: ['top'], bottom: ['bottom'], start: ['start'], end: ['end'],
  insideHorizontal: ['insideHorizontal'], insideVertical: ['insideVertical'], diagonalDown: ['diagonalDown'], diagonalUp: ['diagonalUp'],
} as const satisfies Record<string, readonly Side[]>;
export type BorderChoice = keyof typeof SIDES;

const NO_LINE: BorderLine = { style: 'none', width: 0 };

// Draws lines around and between the selected cells; without a line, takes them away. If all of the table is selected they are the
// table's, and hold for rows to come.
export function setBorders(document: WordDocument, selection: TextSelection, choice: BorderChoice, line: BorderLine | null): TextEdit {
  return withCells(document, selection, (cells) => {
    const { path, table, width, rect } = cells, sides = new Set<Side>(SIDES[choice]), set = line ?? NO_LINE;
    const isAll = rect.top === 0 && rect.left === 0 && rect.bottom === table.rows.length && rect.right >= width && !choice.startsWith('diagonal');
    if (isAll) {
      const own = [...sides].map((side) => [side, set] as const);
      return [
        ...setProps<TableBorders>(document, [...path, 'props', 'borders'], Object.fromEntries(own)),
        ...[...cellsIn(cells, true)].flatMap(({ row, cell, column, span }) => {
          const here = sidesOf(cells, row, column, span), { borders } = table.rows[row]!.cells[cell]!.props;
          return borders ? setSides(document, path, row, cell, Object.fromEntries((['top', 'bottom', 'start', 'end'] as const).filter((side) => sides.has(here[side])).map((side) => [side, null]))) : [];
        }),
      ];
    }
    return [
      ...[...cellsIn(cells, true)].flatMap(({ row, cell, column, span }) => {
        const here = sidesOf(cells, row, column, span);
        const change = Object.fromEntries([
          ...(['top', 'bottom', 'start', 'end'] as const).filter((side) => sides.has(here[side])), ...(['diagonalDown', 'diagonalUp'] as const).filter((side) => sides.has(side)),
        ].map((side) => [side, set]));
        return setSides(document, path, row, cell, change);
      }),
      ...beside(document, cells, sides, set),
    ];
  });
}

const setSides = (document: WordDocument, table: Path, row: number, cell: number, change: Patch<TableBorders>): Op[] =>
  setProps<TableBorders>(document, [...cellPath({ table, row, cell }), 'props', 'borders'], change);

// Which side of the rectangle each side of a cell in it is.
const sidesOf = ({ rect }: SelectedCells, row: number, column: number, span: number): Record<'top' | 'bottom' | 'start' | 'end', Side> => ({
  top: row === rect.top ? 'top' : 'insideHorizontal', bottom: row === rect.bottom - 1 ? 'bottom' : 'insideHorizontal',
  start: column === rect.left ? 'start' : 'insideVertical', end: column + span === rect.right ? 'end' : 'insideVertical',
});

// The cells around have a side in common with those selected, which has to be the same or it is a matter of luck which one shows.
function beside(document: WordDocument, { path, grid, rect }: SelectedCells, sides: ReadonlySet<Side>, line: BorderLine): Op[] {
  const { top, bottom, left, right } = rect;
  return grid.flatMap((row, r) => row.flatMap(({ column, span }, cell) => {
    const within = r >= top && r < bottom, across = column >= left && column + span <= right;
    const side = across && r === top - 1 && sides.has('top') ? 'bottom' : across && r === bottom && sides.has('bottom') ? 'top'
      : within && column + span === left && sides.has('start') ? 'end' : within && column === right && sides.has('end') ? 'start' : undefined;
    return side ? setSides(document, path, r, cell, { [side]: line }) : [];
  }));
}

// ---- sizes ----

// Gives columns of a table their widths, by index; cells that have one of their own follow.
function setWidths(document: WordDocument, path: Path, widths: Readonly<Record<number, number>>): Op[] {
  const table = get(document, path) as Table, columns = table.columns.map((width, i) => Math.max(1, widths[i] ?? width)), after = { ...table, columns };
  return [
    ...columns.flatMap((width, i): Op[] => (width === table.columns[i] ? [] : [{ path: [...path, 'columns', i], set: width }])),
    ...gridCells(table).flatMap((row, r) => row.flatMap(({ column, span }, cell) => {
      const { width } = table.rows[r]!.cells[cell]!.props, now = widthBetween(after, column, column + span);
      return typeof width === 'number' && now !== widthBetween(table, column, column + span) ? setCell(document, path, r, cell, { width: now }) : [];
    })),
  ];
}

export const setColumnWidth = (document: WordDocument, selection: TextSelection, width: number): TextEdit =>
  withCells(document, selection, ({ path, rect: { left, right } }) => setWidths(document, path, Object.fromEntries(range(left, right).map((column) => [column, width]))));

// The line between two columns dragged: what one gains the other loses. The last one makes the table wider.
export function resizeColumn(document: WordDocument, selection: TextSelection, path: Path, column: number, by: number): TextEdit {
  const { columns } = get(document, path) as Table, width = columns[column], next = columns[column + 1], least = 10;
  if (width === undefined) return { ops: [], selection };
  const most = next === undefined ? Infinity : Math.max(0, next - least), change = Math.max(Math.min(0, least - width), Math.min(most, by));
  return { ops: setWidths(document, path, { [column]: width + change, ...(next !== undefined && { [column + 1]: next - change }) }), selection };
}

export const distributeColumns = (document: WordDocument, selection: TextSelection): TextEdit => withCells(document, selection, ({ path, table, width, several, rect }) => {
  const [left, right] = several ? [rect.left, rect.right] : [0, Math.min(width, table.columns.length)], each = widthBetween(table, left, right) / (right - left);
  return setWidths(document, path, Object.fromEntries(range(left, right).map((column) => [column, each])));
});

// Makes rows equally high, as high as they are together: `heights` are what they have on the page.
export const distributeRows = (document: WordDocument, selection: TextSelection, heights: readonly number[]): TextEdit => withCells(document, selection, ({ path, table, several, rect }) => {
  const rows = several ? range(rect.top, rect.bottom) : range(0, table.rows.length), points = rows.reduce((sum, row) => sum + (heights[row] ?? 0), 0) / rows.length;
  return points > 0 ? rows.flatMap((row) => setRow(document, path, row, { height: { points, rule: 'atLeast' } })) : [];
});

// How the table finds its width: by what is in it, by the room there is, or as it is told.
export const autoFit = (document: WordDocument, selection: TextSelection, to: 'content' | 'window' | 'fixed'): TextEdit => withCells(document, selection, ({ path, table, grid }) => {
  const all = [...cellsIn({ grid, rect: { top: 0, bottom: table.rows.length, left: 0, right: gridWidth(table) } }, true)];
  const cells = (width: (column: number, span: number) => CellProps['width'] | null): Op[] => all.flatMap(({ row, cell, column, span }) => setCell(document, path, row, cell, { width: width(column, span) ?? null }));
  const props = (change: Patch<TableProps>): Op[] => setProps<TableProps>(document, [...path, 'props'], change);
  switch (to) {
    case 'content': return [...props({ layout: null, width: 'auto' }), ...cells(() => null)];
    case 'fixed': return [...props({ layout: 'fixed', width: null }), ...cells((column, span) => widthBetween(table, column, column + span))];
    case 'window': {
      const width = widthBetween(table, 0, table.columns.length), room = roomAt(document, path.slice(0, -1), path.at(-1) as number);
      return [
        ...props({ layout: null, width: { percent: 1 } }), ...cells((column, span) => ({ percent: widthBetween(table, column, column + span) / width })),
        ...table.columns.flatMap((column, i): Op[] => (Math.abs(width - room) < 0.01 ? [] : [{ path: [...path, 'columns', i], set: (column * room) / width }])),
      ];
    }
  }
});
