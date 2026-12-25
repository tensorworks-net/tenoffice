// Which cells of a sheet belong to a pivot table.
import type { CellRange } from '../grid.ts';
import type { PivotTable } from '../model.ts';
import { parseRange } from '../refs.ts';

// The cells of a table, and those of the filters above it.
export function areasOf({ range, body }: Pick<PivotTable, 'range' | 'body'>): CellRange[] {
  const area = parseRange(range), { pages } = body ?? {};
  if (!area) return [];
  if (!pages || area.top <= pages.rows) return [area];
  return [
    area,
    { top: area.top - pages.rows - 1, bottom: area.top - 2, left: area.left, right: area.left + pages.columns * 3 - 2 },
  ];
}
