// Opening and saving workbooks, each format loaded when it is first needed. This is all of `tenoffice/sheets` that somebody needs who
// only opens a file, so it is by itself: `tenoffice` loads this and not what workbooks are made with.
import type { Format, WriteOptions } from '../core/document/document.ts';
import { openFile, saveFile, type OpenOptions } from '../core/document/files.ts';
import { EMPTY_GRID } from './grid.ts';
import type { Workbook } from './model.ts';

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
