// What there is to see in the cells of an area: values, merged cells, and formats with all that has a say in them. From
// the bottom up these are the usual style, tables and pivot tables, the cell's own format, and conditional formats.
import { isParagraph } from '../../core/text/text.ts';
import { mergeFormat, internFormat } from '../format.ts';
import type { CellRange } from '../grid.ts';
import type { Cell, CellFormat, CellPicture, CellValue, Scalar, Sheet, Workbook } from '../model.ts';
import { type CellConditions, conditionsIn } from './conditions/rules.ts';
import { cellsOf, type SheetEnvironment } from './environment.ts';
import { linksIn } from './extras.ts';
import type { LineOptions } from './line.ts';
import { type Look, type Looks, looksOf } from './look.ts';
import { mergeAt, mergesOf } from './merges.ts';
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
  readonly isLink?: boolean;               // the whole text is one, in a sheet that shows it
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

const MOST_LETTERS = 32_767;               // that a cell of Excel can have. In files of other kinds there may be more

const lineOptions = ({ calculation, dialect }: Workbook, { locale }: SheetEnvironment): LineOptions =>
  ({ ...(locale && { locale }), ...(calculation.date1904 && { date1904: true }), ...(calculation.decimals !== undefined && { decimals: calculation.decimals }), ...(dialect === 'opendocument' && { keepsBreaks: true }) });

// Whether parts of a text are links, and so not all of it.
const hasLinks = (value: CellValue | undefined): boolean => 
  typeof value === 'object' && 'blocks' in value && value.blocks.some((block) => isParagraph(block) && block.content.some(({ props }) => props.link));

export function viewOf(workbook: Workbook, index: number, area: CellRange, environment: SheetEnvironment): AreaView {
  const sheet = workbook.sheets[index]!, { grid, view = {} } = sheet, cells = cellsOf(workbook, environment);
  const looks = looksOf(workbook, environment.fonts, environment.paper);
  const inTables = tableFormats(workbook, sheet), inPivots = pivotFormats(workbook, sheet);
  const conditions = conditionsIn(workbook, index, area, environment);
  const merges = mergesOf(sheet).in(area).map(({ value }) => value);
  const { link } = looks.rules, links = link && sheet.links?.length ? linksIn(sheet) : undefined;
  const isLink = (row: number, column: number, { formula, value }: Cell): boolean =>
    (formula === undefined ? !!links?.at(row, column).length && !hasLinks(value) : /^HYPERLINK\(/i.test(formula));
  const at = (row: number, column: number): CellView => {
    const cell = grid.cell(row, column);
    const own: CellFormat | undefined = cell ? cell.format : grid.row(row)?.format ?? grid.column(column)?.format;
    const actual = cells.value(index, row, column), under = inTables?.(row, column) ?? inPivots?.(row, column);
    const all = view.formulas && cell?.formula !== undefined ? `=${cell.formula}` : actual === 0 && view.zeros === false ? undefined : actual;
    const format = looks.resolved(own, under), found = conditions?.(row, column, actual);
    // To the calculation a picture is an error; a formula may also have come to something else since.
    const isLong = typeof all === 'string' && all.length > MOST_LETTERS, value = isLong ? all.slice(0, MOST_LETTERS) : all;
    const picture = typeof value === 'object' ? cell?.picture : undefined;
    const leads = link !== undefined && cell !== undefined && isLink(row, column, cell);
    const formats = [format, found?.format, leads ? { font: link } : undefined].filter((one) => one !== undefined);
    return {
      row, column, value: picture ? undefined : value, ...(picture && { picture }), look: looks.of(formats.length > 1 ? internFormat(formats.reduce(mergeFormat)) : format),
      ...(cell?.value !== undefined && cell.formula === undefined && !isLong && { source: cell.value }), ...(found && { conditions: found }), ...(leads && { isLink: true }),
      ...(cell?.phonetic && cell.extra && value === actual && { sounds: cell.extra }),
    };
  };
  return {
    area, looks, options: lineOptions(workbook, environment), merges, at,
    isMerged: (row, column) => mergeAt(sheet, row, column) !== undefined,
    isEmpty: (row, column) => cells.value(index, row, column) === undefined && grid.cell(row, column)?.formula === undefined,
  };
}
