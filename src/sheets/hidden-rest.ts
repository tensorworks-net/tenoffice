// Rows that are hidden down to the last one, as LibreOffice's users have them below a form. Excel has one setting for that;
// written row by row they would be a million entries in each sheet.
import { gridFrom, MAX_ROWS } from './grid.ts';
import type { RowInfo, Sheet } from './model.ts';
import type { Stretch } from './stretches.ts';

// The sheet with `zeroHeight` for them: then the rows above that nothing was said of must be named, for they show.
export function withHiddenRest(sheet: Sheet): Sheet {
  const { grid, defaults } = sheet, last = grid.rowInfos.at(-1);
  if (!last || defaults?.zeroHeight || last.at + last.count < MAX_ROWS || !isOnlyHidden(last.info)) return sheet;
  const from = Math.max(last.at, (grid.used?.bottom ?? -1) + 1), rows: Stretch<RowInfo>[] = [];
  let next = 0;
  for (const { at, count, info } of [...grid.rowInfos.slice(0, -1), { ...last, count: from - last.at }]) {
    if (at > next) rows.push({ at: next, count: at - next, info: {} });
    if (count) rows.push({ at, count, info });
    next = at + count;
  }
  return { ...sheet, grid: gridFrom({ ...grid.lists, rows }), defaults: { ...defaults, zeroHeight: true } };
}

const isOnlyHidden = ({ hidden, format, level, collapsed }: RowInfo): boolean => hidden === true && !format && !level && !collapsed;
