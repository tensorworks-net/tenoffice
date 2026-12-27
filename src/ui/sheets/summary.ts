// What the cells that are selected come to: their sum, average and count, as the corner below the sheet says it.
import type { CellSource } from '../../sheets/layout/environment.ts';
import { type SheetSelection, selected } from '../../sheets/edit/selection.ts';
import type { Workbook } from '../../sheets/model.ts';
import { formatOf } from '../../sheets/format.ts';
import { formatValue } from '../../sheets/number/index.ts';

export interface Summary {
  readonly count: number;                  // of cells that are not empty
  readonly numbers: number;
  readonly sum: number;
  readonly least: number;
  readonly greatest: number;
  readonly code: string;                   // the format of the first number, for the sum of dollars is dollars
}

// Undefined: there is nothing in them. Only cells that are there are looked at, so a whole column is no more than what is in it.
export function summaryOf(workbook: Workbook, selection: SheetSelection, values: Pick<CellSource, 'value'>): Summary | undefined {
  const { index, sheet, ranges } = selected(workbook, selection), seen = ranges.length > 1 ? new Set<number>() : undefined;
  let count = 0, numbers = 0, sum = 0, least = Infinity, greatest = -Infinity, code: string | undefined;
  for (const range of ranges) {
    for (const [row, column, cell] of sheet.grid.cells(range)) {
      if (cell.value === undefined && cell.formula === undefined) continue;
      if (seen) {                          // ranges may lie over each other
        const key = row * 16384 + column;
        if (seen.has(key)) continue;
        seen.add(key);
      }
      if (sheet.grid.row(row)?.hidden) continue;
      const value = cell.formula === undefined ? cell.value : values.value(index, row, column);
      if (value === undefined || value === '') continue;
      count++;
      if (typeof value !== 'number') continue;
      numbers++;
      sum += value;
      least = Math.min(least, value);
      greatest = Math.max(greatest, value);
      code ??= formatOf(sheet, row, column)?.number ?? 'General';
    }
  }
  return count ? { count, numbers, sum, least, greatest, code: code ?? 'General' } : undefined;
}

// Sums of tenths are not to end in …0000001.
const plain = (value: number): number => Number(value.toPrecision(12));
export const inWords = (value: number, code: string, locale?: string): string => (code === 'General' ? new Intl.NumberFormat(locale ?? 'en-US', { maximumFractionDigits: 6 }).format(plain(value)) : formatValue(plain(value), code, { ...(locale && { locale }) }).text.trim());
