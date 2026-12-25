// New workbooks, and the pieces of them that others make sheets from.
import { OFFICE_THEME } from '../core/drawing/office-theme.ts';
import { internFormat, NORMAL } from './format.ts';
import { EMPTY_GRID, type Grid } from './grid.ts';
import type { NamedStyle, Sheet, Workbook } from './model.ts';

export const NORMAL_STYLE: NamedStyle = {
  format: internFormat({ font: { font: { latin: 'Calibri' }, size: 11, color: { theme: 'dk1' }, family: 2, scheme: 'minor' } }),
  builtin: 0,
};

export interface NewWorkbook {
  readonly sheets?: readonly (Partial<Sheet> & { readonly name: string })[]; // default: one, 'Sheet1'
}

// A workbook with these sheets, that otherwise looks like a new one in Excel.
export function createWorkbook({ sheets = [{ name: 'Sheet1' }] }: NewWorkbook = {}): Workbook {
  return {
    kind: 'sheets', sheets: sheets.map((sheet, i) => createSheet(sheet.name, String(i + 1), sheet.grid, sheet)), names: [], styles: { [NORMAL]: NORMAL_STYLE }, theme: OFFICE_THEME,
    calculation: {}, media: {}, properties: {},
  };
}

export const createSheet = (name: string, id: string, grid: Grid = EMPTY_GRID, rest: Partial<Sheet> = {}): Sheet => ({ ...rest, id, name, grid });

const FORBIDDEN = /[\\/?*[\]:]/g, LONGEST = 31;

// A name that a sheet can have beside `others`: without what Excel does not allow, not too long, and not there yet.
export function sheetName(wanted: string, others: readonly string[] = []): string {
  const taken = new Set(others.map((name) => name.toLowerCase())), base = wanted.replace(FORBIDDEN, ' ').replace(/^'+|'+$/g, '').trim().slice(0, LONGEST) || 'Sheet';
  let name = base;
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base.slice(0, LONGEST - String(i).length - 3)} (${i})`;
  return name;
}
