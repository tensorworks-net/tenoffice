// What the cells of a printed page are to those who have it read to them, or who take the table out of a PDF: a table that
// goes on from page to page, with its rows and the cells that are heads of others.
import type { Tag } from '../../../core/paint/scene.ts';
import type { CellRange } from '../../grid.ts';
import type { Sheet } from '../../model.ts';
import { parseRange } from '../../refs.ts';
import type { CellTags } from '../cells.ts';
import { isWithin } from '../ranges.ts';
import type { Titles } from './setup.ts';

export const ASIDE: Tag = { role: 'Artifact' };

// How many of the lines from `first` to `last` are on the page.
const span = (first: number, last: number, end: number): number => Math.min(last, end) - first + 1;

// There is one of each in a workbook, on however many pages.
export const tableTag = ({ id }: Sheet): Tag => ({ role: 'Table', id: `sheet ${id}`, continued: true });

// For the cells of a range that stands on one page. What reaches into it from beside has been read where it begins.
export function tagsOf({ id, tables = [] }: Sheet, range: CellRange, { rows: heads, columns: sides }: Titles): CellTags {
  const headers = tables.flatMap(({ range: text, header = true }) => {
    const table = header ? parseRange(text) : undefined;
    return table ? [{ ...table, bottom: table.top }] : [];
  });
  const isHead = (row: number, column: number): boolean =>
    (heads !== undefined && row >= heads[0] && row <= heads[1]) || headers.some((header) => isWithin(header, row, column));
  const isSide = (column: number): boolean => sides !== undefined && column >= sides[0] && column <= sides[1];
  return {
    row: (row) => (row < range.top || row > range.bottom ? ASIDE : { role: 'TR', id: `sheet ${id} row ${row + 1}`, continued: true }),
    cell(row, column, merge) {
      if (!isWithin(range, row, column)) return ASIDE;
      const head = isHead(row, column), side = !head && isSide(column);
      const rows = merge ? span(row, merge.bottom, range.bottom) : 1, columns = merge ? span(column, merge.right, range.right) : 1;
      return { role: head || side ? 'TH' : 'TD', ...(side && { scope: 'Row' }), ...(rows > 1 && { rows }), ...(columns > 1 && { columns }) };
    },
  };
}
