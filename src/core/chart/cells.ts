// Finds out what is what in a range of cells that a chart is made of, as Excel does: names in the first row, categories
// in the first columns, a series in each of the others. Or the other way round if the range is wider than high.
import type { ChartData, DataValue } from './model.ts';
import type { ChartKind } from './create.ts';
import { isDate } from './paint/number.ts';
import { largest } from './scale.ts';

export interface SourceCell {
  readonly value: DataValue;
  readonly format?: string;
}

export interface SourceSeries {
  readonly name?: ChartData;
  readonly values: ChartData;
  readonly categories?: ChartData;         // its own ones, instead of the source's
  readonly sizes?: ChartData;
}
export interface ChartSource {
  readonly categories?: ChartData;         // or x values
  readonly series: readonly SourceSeries[];
}

export interface CellsOptions {
  readonly kind?: ChartKind;               // scatter charts have x values where others have categories
  readonly byRow?: boolean;                // a series is a row. Absent: whichever makes fewer of them
  readonly formula?: (top: number, left: number, bottom: number, right: number) => string; // how the chart refers to these cells, counted in the range from 0
}

const BLANK: SourceCell = { value: null };
const isBlank = ({ value }: SourceCell): boolean => value === null || value === '';
const isName = (cell: SourceCell): boolean => !isBlank(cell) && (typeof cell.value === 'string' || (cell.format !== undefined && isDate(cell.format)));

export function sourceFromCells(cells: readonly (readonly SourceCell[])[], { kind, byRow, formula }: CellsOptions = {}): ChartSource {
  const height = cells.length, width = largest(cells.map((row) => row.length));
  const at = (row: number, column: number): SourceCell => cells[row]?.[column] ?? BLANK;
  const turned = byRow ?? width - headed(at, height, width) > height - headed((row, column) => at(column, row), width, height);
  // From here on series are columns; `cell` and `data` turn that back.
  const [rows, columns] = turned ? [width, height] : [height, width];
  const cell = (row: number, column: number): SourceCell => (turned ? at(column, row) : at(row, column));
  const data = (top: number, left: number, bottom: number, right = left, values = range(top, bottom).map((row) => cell(row, left))): ChartData => {
    const format = values.find(({ format: own }) => own !== undefined)?.format, others = values.flatMap(({ format: own }, i) => (own !== undefined && own !== format ? [[i, own] as const] : []));
    const levels = range(left, right - 1).map((column) => range(top, bottom).map((row) => cell(row, column).value)).reverse();
    const inner = right > left ? range(top, bottom).map((row) => cell(row, right).value) : values.map(({ value }) => value);
    return {
      ...(formula && { formula: turned ? formula(left, top, right, bottom) : formula(top, left, bottom, right) }), values: inner,
      ...(levels.length && { levels }), ...(format !== undefined && { format }), ...(others.length && { formats: Object.fromEntries(others) }),
    };
  };
  if (!rows || !columns) return { series: [] };

  const isXY = kind !== undefined && XY.has(kind), names = headed((row, column) => cell(column, row), columns, rows) > 0 ? 1 : 0;
  const first = isXY ? Number(columns > 1) : headed(cell, rows, columns), last = rows - 1;
  const step = kind !== undefined && SIZED.has(kind) && columns - first > 1 ? 2 : 1;
  const series = range(first, columns - 1).filter((column) => (column - first) % step === 0).map((column): SourceSeries => ({
    ...(names && !isBlank(cell(0, column)) && { name: data(0, column, 0) }),
    values: data(names, column, last),
    ...(step === 2 && column + 1 < columns && { sizes: data(names, column + 1, last) }),
  }));
  return { ...(first && { categories: data(names, 0, last, first - 1) }), series };
}

const XY: ReadonlySet<ChartKind> = new Set<ChartKind>(['scatter', 'scatterSmoothMarkers', 'scatterSmooth', 'scatterLinesMarkers', 'scatterLines', 'bubble', 'bubble3D']);
const SIZED: ReadonlySet<ChartKind> = new Set<ChartKind>(['bubble', 'bubble3D']);

const range = (from: number, to: number): number[] => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

// How many of the first columns have names: all that hold nothing but text or dates, below the first row. If the corner
// is empty, the first column has names even if these are numbers, such as years.
function headed(cell: (row: number, column: number) => SourceCell, rows: number, columns: number): number {
  let count = 0;
  while (count < columns - 1) {
    const below = range(rows > 1 ? 1 : 0, rows - 1).map((row) => cell(row, count)), said = below.filter((found) => !isBlank(found));
    if (!said.length || !said.every(isName)) break;
    count++;
  }
  return count || (columns > 1 && rows > 1 && isBlank(cell(0, 0)) && !isBlank(cell(1, 0)) ? 1 : 0);
}
