// Opening and saving workbooks, each format loaded when it is first needed. This is all of `tenoffice/sheets` that somebody needs who
// only opens a file, so it is by itself: `tenoffice` loads this and not what workbooks are made with.
import type { Format, WriteOptions } from '../core/document/document.ts';
import { openFile, saveFile, writtenBy, type OpenOptions, type SavedAs } from '../core/document/files.ts';
import type { CsvReadOptions, CsvWriteOptions } from './csv/index.ts';
import { EMPTY_GRID } from './grid.ts';
import type { HtmlWriteOptions } from './html/index.ts';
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
  numbers: async () => (await import('./numbers/index.ts')).numbers,
  lotus: async () => (await import('./lotus/index.ts')).lotus,
  quattro: async () => (await import('./quattro/index.ts')).quattro,
  eth: async () => (await import('./eth/index.ts')).eth,
  prn: async () => (await import('./prn/index.ts')).prn,
} satisfies Record<string, () => Promise<Format<Workbook>>>;

export type WorkbookFormat = keyof typeof FORMATS;
// Some formats have more to choose: the delimiter of CSV, which sheet is to become HTML.
export type WorkbookWriteOptions = WriteOptions | CsvWriteOptions | HtmlWriteOptions;
export interface WorkbookOpenOptions extends OpenOptions, Omit<CsvReadOptions, 'name'> {}
export const WORKBOOK_FORMATS = Object.keys(FORMATS) as readonly WorkbookFormat[];
const FILES = {
  noun: 'workbook', formats: FORMATS,
  readAs: {
    ooxml: 'xlsx', xlt: 'xls', xlw: 'xls', mht: 'html', txt: 'tsv', md: 'csv', tab: 'tsv', sylk: 'slk',
    wks: 'lotus', wk1: 'lotus', wk2: 'lotus', wk3: 'lotus', wk4: 'lotus', 123: 'lotus',
    wq1: 'quattro', wq2: 'quattro', wb1: 'quattro', wb2: 'quattro', wb3: 'quattro', qpw: 'quattro',
  },
} as const;

export const savedAs = (): Promise<readonly SavedAs[]> => writtenBy(FILES);

// Everybody may count on a sheet being there. Where none is, or none is left of a damaged file, there is an empty one.
export async function read(data: Uint8Array, options?: WorkbookOpenOptions): Promise<Workbook> {
  const workbook = await openFile(FILES, data, options);
  if (workbook.sheets.length) return workbook;
  options?.onWarning?.({ message: 'There are no sheets in the file' });
  return { ...workbook, sheets: [{ id: 'sheet1', name: 'Sheet1', grid: EMPTY_GRID }] };
}

const POORER: ReadonlySet<WorkbookFormat> = new Set(['csv', 'tsv', 'dif', 'html', 'slk']); // which losses.ts knows

// Formulas are written with the results they have. Those of a new or a changed workbook come from `calculate`: Excel would
// work them out when it opens the file, but in a format that has only results they are missing.
export async function write(
  workbook: Workbook,
  format: WorkbookFormat = 'xlsx',
  options?: WorkbookWriteOptions,
): Promise<Uint8Array<ArrayBuffer>> {
  const data = await saveFile(FILES, workbook, format, options);
  if (options?.onWarning && POORER.has(format)) {
    const { lossesOf } = await import('./losses.ts');
    for (const message of lossesOf(workbook, format)) options.onWarning({ message });
  }
  return data;
}
