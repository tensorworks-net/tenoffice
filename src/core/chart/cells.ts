// Finds out what is what in a range of cells that a chart is made of, as Excel does: names in the first row, categories
// in the first columns, a series in each of the others. Or the other way round if the range is wider than high.
import type { ChartData, DataValue } from './model.ts';
import type { ChartKind } from './create.ts';
import { isDate } from './paint/number.ts';
import { largest } from './scale.ts';

export interface SourceCell {
  readonly value: DataValue;
  readonly format?: string;
  readonly text?: string;                  // what the cell shows, for a number among names. Default: the number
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
const nameOf = ({ value, text }: SourceCell): DataValue => (typeof value === 'number' ? text ?? String(value) : value);
const isName = (cell: SourceCell): boolean => !isBlank(cell) && (typeof cell.value === 'string' || (cell.format !== undefined && isDate(cell.format)));

export function sourceFromCells(cells: readonly (readonly SourceCell[])[], { kind, byRow, formula }: CellsOptions = {}): ChartSource {
  const height = cells.length, width = largest(cells.map((row) => row.length));
  const at = (row: number, column: number): SourceCell => cells[row]?.[column] ?? BLANK;
  const turned = byRow ?? width - headed(at, height, width) > height - headed((row, column) => at(column, row), width, height);
  // From here on series are columns; `cell` and `data` turn that back.
  const [rows, columns] = turned ? [width, height] : [height, width];
  const cell = (row: number, column: number): SourceCell => (turned ? at(column, row) : at(row, column));
  const column = (at: number, top: number, bottom: number): SourceCell[] => range(top, bottom).map((row) => cell(row, at));
  const place = (top: number, left: number, bottom: number, right: number): Pick<ChartData, 'formula'> =>
    (formula ? { formula: turned ? formula(left, top, right, bottom) : formula(top, left, bottom, right) } : {});
  const data = (at: number, top: number, bottom: number): ChartData => {
    const found = column(at, top, bottom), format = found.find(({ format: own }) => own !== undefined)?.format;
    const others = found.flatMap(({ value, format: own }, i) => (value !== null && own !== undefined && own !== format ? [[i, own] as const] : []));
    return {
      ...place(top, at, bottom, at), values: found.map(({ value }) => value),
      ...(format !== undefined && { format }), ...(others.length && { formats: Object.fromEntries(others) }),
    };
  };
  // Names are numbers only if all of them are: a chart has either the one or the other.
  const namesIn = (top: number, left: number, bottom: number, right = left): ChartData => {
    const [inner = [], ...levels] = range(left, right).map((at) => column(at, top, bottom)).reverse();
    if (!levels.length && !inner.some((one) => !isBlank(one) && typeof one.value === 'string')) return data(left, top, bottom);
    return { ...place(top, left, bottom, right), values: inner.map(nameOf), ...(levels.length && { levels: levels.map((level) => level.map(nameOf)) }) };
  };
  if (!rows || !columns) return { series: [] };

  const isXY = kind !== undefined && XY.has(kind), names = headed((row, column) => cell(column, row), columns, rows) > 0 ? 1 : 0;
  const first = isXY ? Number(columns > 1) : headed(cell, rows, columns), last = rows - 1;
  const step = kind !== undefined && SIZED.has(kind) && columns - first > 1 ? 2 : 1;
  const series = range(first, columns - 1).filter((at) => (at - first) % step === 0).map((at): SourceSeries => ({
    ...(names && !isBlank(cell(0, at)) && { name: { ...place(0, at, 0, at), values: [nameOf(cell(0, at))] } }),
    values: data(at, names, last),
    ...(step === 2 && at + 1 < columns && { sizes: data(at + 1, names, last) }),
  }));
  return { ...(first && { categories: isXY ? data(0, names, last) : namesIn(names, 0, last, first - 1) }), series };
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
