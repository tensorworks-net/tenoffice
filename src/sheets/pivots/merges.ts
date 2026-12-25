// Labels as cells that are merged over all that they are for, which a pivot table may want: an item over the lines of its
// own items, and a total over the levels that it has no items of.
import type { CellRange } from '../grid.ts';
import type { PivotCacheField, PivotLine, PivotTable } from '../model.ts';
import { labelColumns, layoutOf } from './cells.ts';
import { axesOf } from './fields.ts';
import { itemKey, VALUES } from './values.ts';

// Ranges from the first cell of the table on.
export function mergedLabels(pivot: PivotTable, fields: readonly PivotCacheField[]): CellRange[] {
  const { body, options } = pivot;
  if (!options?.merged || !body) return [];
  const { rows, columns } = axesOf(pivot), { top, left } = body, places = labelColumns(pivot, fields);
  const down = spansOf(rows, body.rows, (level) => places[level]!, left, (field) => layoutOf(pivot, fields, field) === 'tabular');
  const across = spansOf(columns, body.columns, (level) => 1 + level, top, () => true);
  return [
    ...down.map(({ lines, lanes }) => ({ top: top + lines[0], bottom: top + lines[1], left: lanes[0], right: lanes[1] })),
    ...across.map(({ lines, lanes }) => ({ top: lanes[0], bottom: lanes[1], left: left + lines[0], right: left + lines[1] })),
  ];
}

interface Span {
  readonly lines: readonly [first: number, last: number];
  readonly lanes: readonly [first: number, last: number]; // the columns that labels of rows are in, or the rows of those of columns
}

// Each level of an axis has its items in a lane; the lanes end before `end`.
function spansOf(
  axis: readonly number[], lines: readonly PivotLine[],
  laneOf: (level: number) => number,
  end: number,
  isMerged: (field: number) => boolean,
): Span[] {
  const found: Span[] = [],
    levels = lines.map((line) => pathOf(axis, line));
  lines.forEach(({ kind }, i) => {
    const lane = laneOf(kind === 'grand' ? 0 : levels[i]!.length);
    if ((kind === 'grand' || kind === 'subtotal') && lane < end - 1) found.push({ lines: [i, i], lanes: [lane, end - 1] });
  });
  axis.forEach((field, level) => {
    if (!isMerged(field)) return;
    let first = 0;
    for (let i = 1; i <= lines.length; i++) {
      const before = levels[i - 1]!,
        now = levels[i] ?? [];
      if (now.length > level && now.slice(0, level + 1).every((key, j) => key === before[j])) continue;
      if (before.length > level && i - 1 > first) found.push({ lines: [first, i - 1], lanes: [laneOf(level), laneOf(level)] });
      first = i;
    }
  });
  return found;
}

// What a line is of, for each level: a total only as far as it is below something, for its own label is another one.
function pathOf(axis: readonly number[], { items = [], kind, data }: PivotLine): string[] {
  if (kind === 'grand' || kind === 'blank') return [];
  const path = items.map(itemKey), names = axis.indexOf(VALUES);
  if (names >= 0 && names <= path.length && data !== undefined && kind === undefined) path.splice(names, 0, `#${data}`);
  else if (kind === 'subtotal') {
    path.pop();
    if (names >= 0 && names <= path.length && data !== undefined) path.splice(names, 0, `#${data}`);
  }
  return path;
}
