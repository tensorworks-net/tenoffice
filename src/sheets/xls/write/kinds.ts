// Macro sheets and dialogs have fewer records than worksheets. What there is none for is left out, and counted as lost.
import { Grid } from '../../grid.ts';
import type { Sheet } from '../../model.ts';
import type { Losses } from './losses.ts';

export function sheetOfKind(sheet: Sheet, losses: Losses): Sheet {
  if (sheet.type !== 'macro' && sheet.type !== 'dialog') return sheet;
  const { merges = [], links = [], conditions = [], validations = [], tables = [], pivots = [], ...macro } = sheet;
  losses.add('kind', [merges, links, conditions, validations, tables, pivots].flat().length);
  if (sheet.type === 'macro') return macro;
  const { filter, background, grid, ...dialog } = macro;
  losses.add('kind', [filter, background, grid.used].filter((one) => one !== undefined).length);
  return { ...dialog, grid: new Grid({ chunks: [], rows: [], columns: grid.columnInfos }) };
}
