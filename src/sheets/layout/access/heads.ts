// Which cells are the headings of others: those of the tables on a sheet, and the top row of what can be filtered.
import type { AccessRole } from '../../../core/access/tree.ts';
import type { CellRange } from '../../grid.ts';
import type { Sheet } from '../../model.ts';
import { parseRange } from '../../refs.ts';
import { memoize } from '../memo.ts';

export interface Heads {
  roleAt(row: number, column: number): AccessRole;
  // The title of a column in a table that is in sight without its headings, whose first row in sight is `row`.
  titleOf(column: number, row: number): string | undefined;
}

interface Headed {
  readonly range: CellRange;
  readonly hasTop: boolean;
  readonly hasSide: boolean;
  readonly titles?: readonly string[];
}

export const headsOf = memoize((sheet: Pick<Sheet, 'tables' | 'filter'>): Heads => {
  const { tables = [], filter } = sheet, filtered = filter && parseRange(filter.range);
  const all: readonly Headed[] = [
    ...tables.flatMap(({ range: name, header, style, columns }): Headed[] => {
      const range = parseRange(name);
      return range ? [{ range, hasTop: header !== false, hasSide: style?.firstColumn === true, titles: columns.map((column) => column.name) }] : [];
    }),
    ...(filtered ? [{ range: filtered, hasTop: true, hasSide: false }] : []),
  ];
  return {
    roleAt(row, column) {
      for (const { range: { top, bottom, left, right }, hasTop, hasSide } of all) {
        if (row < top || row > bottom || column < left || column > right) continue;
        if (hasTop && row === top) return 'columnHeader';
        if (hasSide && column === left) return 'rowHeader';
      }
      return 'cell';
    },
    titleOf(column, row) {
      const table = all.find(({ range: { top, bottom, left, right }, hasTop }) => hasTop && row > top && row <= bottom && column >= left && column <= right);
      return table?.titles?.[column - table.range.left];
    },
  };
});
