// Workbooks: `read` opens any file there is one in, `write` saves it in the format asked for. Each format is loaded when
// it is first needed. Calculating is in `tenoffice/sheets/formula`, showing in `tenoffice/sheets/layout`, changing in
// `tenoffice/sheets/edit`.
import type { Format, WriteOptions } from '../core/document/document.ts';
import { openFile, saveFile, type OpenOptions } from '../core/document/files.ts';
import { EMPTY_GRID } from './grid.ts';
import type { Workbook } from './model.ts';

export * from './model.ts';
export { BUILT_IN_STYLES, solidFill } from './built-in.ts';
export {
  dateNumber, type CellContent, type NewCell, type NewColumn, type NewRow, type NewTable, type NewTableColumn, type RowContent,
} from './content.ts';
export {
  createSheet, createWorkbook, listOf, NORMAL_STYLE, sheetName, type NewChart, type NewCondition, type NewPage, type NewSheet,
  type NewValidation, type NewWorkbook,
} from './create.ts';
export { formatAt, formatOf, formatOver, internFormat, mergeFormat, NORMAL, resolveFormat, styleFormat } from './format.ts';
export {
  EMPTY_GRID, Grid, GridBuilder, gridOf, MAX_COLUMNS, MAX_ROWS, type CellRange, type GridData, type GridEdit,
} from './grid.ts';
export * from './number/index.ts';
export {
  bounds, cellName, columnIndex, columnName, contains, intersection, parseCell, parseRange, parseRanges, rangeName, rangesName,
} from './refs.ts';
export type { NewPivot, PivotItemOf, PivotLevel, PivotMeasure, PivotSteps } from './pivots/create.ts';
export { shiftReferences, type SheetEdit } from './shift.ts';

const FORMATS = {
  xlsx: async () => (await import('./xlsx/index.ts')).xlsx,
  xlsm: async () => (await import('./xlsx/index.ts')).xlsm,
  xltx: async () => (await import('./xlsx/index.ts')).xltx,
  xltm: async () => (await import('./xlsx/index.ts')).xltm,
  xlsb: async () => (await import('./xlsb/index.ts')).xlsb,
  xls: async () => (await import('./xls/index.ts')).xls,
  'xml-excel2003': async () => (await import('./spreadsheetml/index.ts')).spreadsheetml,
  ods: async () => (await import('./ods/index.ts')).ods,
  ots: async () => (await import('./ods/index.ts')).ots,
  fods: async () => (await import('./ods/index.ts')).fods,
  csv: async () => (await import('./csv/index.ts')).csv,
  tsv: async () => (await import('./csv/index.ts')).tsv,
  html: async () => (await import('./html/index.ts')).html,
  slk: async () => (await import('./slk/index.ts')).slk,
  dif: async () => (await import('./dif/index.ts')).dif,
  dbf: async () => (await import('./dbf/index.ts')).dbf,
} satisfies Record<string, () => Promise<Format<Workbook>>>;

export type WorkbookFormat = keyof typeof FORMATS;
export const WORKBOOK_FORMATS = Object.keys(FORMATS) as readonly WorkbookFormat[];
const FILES = {
  noun: 'workbook', formats: FORMATS,
  readAs: { ooxml: 'xlsx', xlt: 'xls', mht: 'html', txt: 'tsv', tab: 'tsv' },
} as const;

// Everybody may count on a sheet being there. Where none is, or none is left of a damaged file, there is an empty one.
export async function read(data: Uint8Array, options?: OpenOptions): Promise<Workbook> {
  const workbook = await openFile(FILES, data, options);
  if (workbook.sheets.length) return workbook;
  options?.onWarning?.({ message: 'There are no sheets in the file' });
  return { ...workbook, sheets: [{ id: 'sheet1', name: 'Sheet1', grid: EMPTY_GRID }] };
}

const ONLY_RESULTS: ReadonlySet<WorkbookFormat> = new Set(['csv', 'tsv', 'html', 'dif', 'dbf']);

// Formulas are written with the results they have. Those of a new or a changed workbook come from `calculate`: Excel would
// work them out when it opens the file, but in a format that has only results they are missing.
export async function write(
  workbook: Workbook,
  format: WorkbookFormat = 'xlsx',
  options?: WriteOptions,
): Promise<Uint8Array<ArrayBuffer>> {
  const data = await saveFile(FILES, workbook, format, options);
  const waiting = options?.onWarning && ONLY_RESULTS.has(format) ? withoutResult(workbook, format === 'html') : 0;
  if (waiting) options!.onWarning!({ message: `${waiting} formulas have no result yet and are left empty: see calculate` });
  return data;
}

function withoutResult({ sheets, activeSheet = 0 }: Workbook, all: boolean): number {
  let count = 0;
  for (const { grid } of all ? sheets : sheets.slice(activeSheet, activeSheet + 1))
    for (const [, , { value, formula }] of grid.cells()) if (formula !== undefined && value === undefined) count++;
  return count;
}
