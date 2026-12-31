// What a workbook holds and this format cannot say. It is counted while the workbook is written, and told in the end: one
// line for each kind of loss on a sheet.
import type { Warning } from '../../../core/document/document.ts';
import type { ExtendedPlotType } from '../../../core/chart/model.ts';
import type { CellRange } from '../../grid.ts';
import type { Sheet } from '../../model.ts';
import { parseCell, parseRange, parseRanges } from '../../refs.ts';
import { fits, LAST_COLUMN, LAST_ROW } from './ranges.ts';

const END = 'beyond row 65,536 or column IV, where this format ends';
const LOSSES = {
  cells: `Cells ${END}`,
  things: `Merges, links, notes, rules, tables and drawings ${END}`,
  kind: 'Merges, links, rules, tables and the like on a sheet of macros or a dialog, which cannot have them in this format',
  formulas: 'Formulas that cannot be written in this format, only their results',
  text: 'Cell texts or formula results shortened to fit the limit of 32,767 characters',
  rules: 'Conditional formats and validations with formulas that cannot be written in this format',
  columns: 'Formulas of table columns whose cells have other ones or none, which this format goes by',
  names: 'Names for formulas that cannot be written in this format',
  formats: 'Looks of cells beyond the 4,000 different ones that this format has room for',
  styles: 'Named styles beyond those 4,000 looks',
  background: 'Pictures behind a sheet of a kind that this format does not have',
  pictures: 'Pictures of a kind that this format does not have',
  charts: 'Charts of kinds that are newer than this format, written as simpler ones',
  categories: 'Charts with a filter, which show all their categories in this format',
  sparklines: 'Groups of sparklines, which this format does not have',
  slicers: 'Slicers, which this format does not have',
  pivots: 'Pivot tables, of which only the cells are written',
  replies: 'Replies to comments, written as part of a note',
  customXml: 'Custom XML data stores that can be read without the workbook password',
  macros: 'Macros, which are not encrypted in this format: they can be read without the password',
  signatures: 'Signatures of macros by later versions of Office, which this format does not have',
} as const;
export type Loss = keyof typeof LOSSES;

export class Losses {
  where: string | undefined;               // the sheet that is being written
  readonly #counts = new Map<string, { readonly loss: Loss; readonly where?: string; count: number }>();

  add(loss: Loss, count = 1): void {
    const { where } = this, key = `${loss} ${where ?? ''}`, found = this.#counts.get(key);
    if (found) found.count += count;
    else if (count) this.#counts.set(key, { loss, ...(where !== undefined && { where }), count });
  }

  tell(onWarning: (warning: Warning) => void): void {
    for (const { loss, where, count } of this.#counts.values()) {
      onWarning({ message: `${LOSSES[loss]}: ${count}`, ...(where !== undefined && { where }) });
    }
  }
}

const NEWER: Readonly<Record<ExtendedPlotType, true>> = {
  waterfall: true, treemap: true, sunburst: true, histogram: true, paretoLine: true, boxWhisker: true, funnel: true, map: true,
};

// What can be seen without writing anything.
export function countLosses(losses: Losses, sheet: Sheet): void {
  const {
    grid, merges = [], links = [], comments = [], conditions = [], validations = [], tables = [], drawings = [], sparklines = [],
  } = sheet;
  losses.add('cells', cellsBeyond(grid));
  const ranges = [
    ...merges, ...links.map(({ range }) => range), ...comments.map(({ cell }) => cell), ...conditions.map(({ ranges }) => ranges),
    ...validations.map(({ ranges }) => ranges),
  ];
  const beyond = (range: CellRange): boolean => !fits(range);
  losses.add('things', ranges.filter((text) => parseRanges(text).some(beyond)).length
    + tables.map(({ range }) => parseRange(range)).filter((range) =>
      range && (range.bottom > LAST_ROW || range.right > LAST_COLUMN)).length
    + drawings.filter(({ anchor }) => {
      const at = 'from' in anchor ? parseCell(anchor.from.cell) : undefined;
      return at && !fits({ top: at.row, bottom: at.row, left: at.column, right: at.column });
    }).length);
  const charts = drawings.flatMap(({ drawing }) => (drawing.type === 'chart' ? [drawing.chart] : []));
  losses.add('charts', charts.filter(({ plots }) => plots.some(({ type }) => type in NEWER)).length);
  losses.add('categories', charts.filter(({ hiddenCategories }) => hiddenCategories?.length).length);
  losses.add('sparklines', sparklines.length);
  losses.add('slicers', drawings.filter(({ slicer }) => slicer !== undefined).length);
  losses.add('replies', comments.filter(({ parent }) => parent !== undefined).length);
}

function cellsBeyond(grid: Sheet['grid']): number {
  const { used } = grid;
  if (!used) return 0;
  let count = 0;
  const areas = [{ ...used, top: LAST_ROW + 1 }, { ...used, bottom: Math.min(used.bottom, LAST_ROW), left: LAST_COLUMN + 1 }];
  for (const area of areas) {
    if (area.top > area.bottom || area.left > area.right) continue;
    for (const [, , { value, formula }] of grid.cells(area)) if (value !== undefined || formula !== undefined) count++;
  }
  return count;
}
