// What there is to see in the cells of an area: values, merged cells, and formats with all that has a say in them. From
// the bottom up these are the usual style, tables and pivot tables, the cell's own format, and conditional formats.
import { mergeFormat, internFormat } from '../format.ts';
import type { CellRange } from '../grid.ts';
import type { CellFormat, CellPicture, CellValue, Scalar, Sheet, Workbook } from '../model.ts';
import { parseRange } from '../refs.ts';
import { type CellConditions, conditionsIn } from './conditions/rules.ts';
import { cellsOf, type SheetEnvironment } from './environment.ts';
import type { LineOptions } from './line.ts';
import { type Look, type Looks, looksOf } from './look.ts';
import { memoize } from './memo.ts';
import { RangeIndex } from './ranges.ts';
import { pivotFormats } from './styles/pivots.ts';
import { tableFormats } from './styles/tables.ts';

export interface CellView {
  readonly row: number;
  readonly column: number;
  readonly value: Scalar | undefined;      // as shown: a formula where the sheet shows formulas, nothing for a zero it hides
  readonly source?: CellValue;             // what the document has, for rich text
  readonly picture?: CellPicture;          // is there instead of a value
  readonly sounds?: string;                // how a text is pronounced, if that is shown, as the file has it
  readonly look: Look;
  readonly conditions?: CellConditions;
}

export interface AreaView {
  readonly area: CellRange;
  readonly looks: Looks;
  readonly options: LineOptions;
  readonly merges: readonly CellRange[];   // that reach into the area
  at(row: number, column: number): CellView;
  isMerged(row: number, column: number): boolean;
  isEmpty(row: number, column: number): boolean; // nothing that text from beside it would cover
}

const NO_MERGES: readonly string[] = [];
export const mergesOf = memoize((merges: readonly string[]): RangeIndex<CellRange> => new RangeIndex(merges.flatMap((name) => {
  const range = parseRange(name);
  return range ? [{ range, value: range }] : [];
})));

export const mergeAt = (sheet: Pick<Sheet, 'merges'>, row: number, column: number): CellRange | undefined =>
  mergesOf(sheet.merges ?? NO_MERGES).at(row, column)[0]?.value;

const MOST_LETTERS = 32_767;               // that a cell of Excel can have. In files of other kinds there may be more

const lineOptions = ({ calculation, dialect }: Workbook, { locale }: SheetEnvironment): LineOptions =>
  ({ ...(locale && { locale }), ...(calculation.date1904 && { date1904: true }), ...(dialect === 'opendocument' && { keepsBreaks: true }) });

export function viewOf(workbook: Workbook, index: number, area: CellRange, environment: SheetEnvironment): AreaView {
  const sheet = workbook.sheets[index]!, { grid, view = {} } = sheet, cells = cellsOf(workbook, environment);
  const looks = looksOf(workbook, environment.fonts, environment.paper);
  const inTables = tableFormats(workbook, sheet), inPivots = pivotFormats(workbook, sheet);
  const conditions = conditionsIn(workbook, index, area, environment);
  const merges = mergesOf(sheet.merges ?? NO_MERGES).in(area).map(({ value }) => value);
  const at = (row: number, column: number): CellView => {
    const cell = grid.cell(row, column);
    const own: CellFormat | undefined = cell ? cell.format : grid.row(row)?.format ?? grid.column(column)?.format;
    const actual = cells.value(index, row, column), under = inTables?.(row, column) ?? inPivots?.(row, column);
    const all = view.formulas && cell?.formula !== undefined ? `=${cell.formula}` : actual === 0 && view.zeros === false ? undefined : actual;
    const format = looks.resolved(own, under), found = conditions?.(row, column, actual);
    // To the calculation a picture is an error; a formula may also have come to something else since.
    const isLong = typeof all === 'string' && all.length > MOST_LETTERS, value = isLong ? all.slice(0, MOST_LETTERS) : all;
    const picture = typeof value === 'object' ? cell?.picture : undefined;
    return {
      row, column, value: picture ? undefined : value, ...(picture && { picture }), look: looks.of(found?.format ? internFormat(mergeFormat(format, found.format)) : format),
      ...(cell?.value !== undefined && cell.formula === undefined && !isLong && { source: cell.value }), ...(found && { conditions: found }),
      ...(cell?.phonetic && cell.extra && value === actual && { sounds: cell.extra }),
    };
  };
  return {
    area, looks, options: lineOptions(workbook, environment), merges, at,
    isMerged: (row, column) => mergeAt(sheet, row, column) !== undefined,
    isEmpty: (row, column) => cells.value(index, row, column) === undefined && grid.cell(row, column)?.formula === undefined,
  };
}
