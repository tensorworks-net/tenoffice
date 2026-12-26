// What cells have for a chart: their values with the formulas that find them again, sorted into series and categories as
// Excel does.
import { sourceFromCells, type ChartSource, type SourceCell } from '../core/chart/cells.ts';
import type { ChartKind } from '../core/chart/create.ts';
import type { ChartData } from '../core/chart/model.ts';
import { formatAt } from './format.ts';
import type { CellRange } from './grid.ts';
import type { Scalar, Workbook } from './model.ts';
import { formatValue } from './number/format.ts';
import { areaName, areaOf } from './refs.ts';

export interface ChartCells {
  readonly sheet: number;
  readonly ranges: readonly CellRange[]; // several that have the same rows, or the same columns, are taken as if they were side by side
  readonly kind?: ChartKind;
  readonly byRow?: boolean; // each row is a series. Default: as Excel guesses
  readonly value: (row: number, column: number) => Scalar | undefined;
}

export function chartSource(workbook: Workbook, { sheet: index, ranges, kind, byRow, value }: ChartCells): ChartSource {
  const { date1904 = false } = workbook.calculation;
  const sheet = workbook.sheets[index]!, rows = linesOf(ranges, 'top', 'bottom'), columns = linesOf(ranges, 'left', 'right');
  const cells = rows.map((row) => columns.map((column): SourceCell => {
    const { number } = formatAt(workbook, sheet, row, column), found = value(row, column);
    return {
      value: plain(found),
      ...(typeof found === 'number' && { text: formatValue(found, number, { date1904 }).text }),
      ...(number !== undefined && number !== 'General' && typeof found !== 'string' && { format: number }), // a word has none
    };
  }));
  const formula = (top: number, left: number, bottom: number, right: number): string => {
    const areas = stretches(rows.slice(top, bottom + 1)).flatMap(([first, last]) =>
      stretches(columns.slice(left, right + 1)).map(([from, to]) =>
        areaName(areaOf({ top: first, left: from, bottom: last, right: to }, true, { sheet: sheet.name })),
      ),
    );
    return areas.length > 1 ? `(${areas.join(',')})` : areas[0]!;
  };
  const source = sourceFromCells(cells, { ...(kind && { kind }), ...(byRow !== undefined && { byRow }), formula });
  return {
    ...source,
    series: source.series.map((series) => ({
      ...series, values: numbersOf(series.values), ...(series.sizes && { sizes: numbersOf(series.sizes) }),
    })),
  };
}

// Texts among the values of a series count as 0, and so do errors but for #N/A, which leaves a gap.
const numbersOf = (data: ChartData): ChartData => ({
  ...data, values: data.values.map((value) => (typeof value === 'string' && value !== '#N/A' ? 0 : value)),
});

const plain = (value: Scalar | undefined): SourceCell['value'] =>
  (value === undefined ? null : typeof value === 'object' ? value.error : typeof value === 'boolean' ? Number(value) : value);

const linesOf = (ranges: readonly CellRange[], from: 'top' | 'left', to: 'bottom' | 'right'): number[] =>
  [...new Set(ranges.flatMap((range) => Array.from({ length: range[to] - range[from] + 1 }, (_, i) => range[from] + i)))];

// Lines that follow each other, as the first and the last of them.
function stretches(lines: readonly number[]): (readonly [first: number, last: number])[] {
  const all: [number, number][] = [];
  for (const line of lines) {
    const last = all.at(-1);
    if (last && last[1] === line - 1) last[1] = line;
    else all.push([line, line]);
  }
  return all;
}
