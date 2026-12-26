// What a workbook has that OpenDocument has no way to say. Whoever saves one is told what the file will not have, each kind
// of thing once for each sheet. What only becomes something like it says so where it is written.
import type { Warning } from '../../core/document/document.ts';
import { parseKept } from '../../core/odf/kept.ts';
import type { AutoFilter, FilterColumn, Sheet, Workbook } from '../model.ts';
import { parseRange } from '../refs.ts';

// What a protected sheet may still allow, in the names of the file and ours. For all else there is no name.
export const ALLOWED = {
  'select-protected-cells': 'selectLockedCells', 'select-unprotected-cells': 'selectUnlockedCells', 'insert-columns': 'insertColumns', 'insert-rows': 'insertRows',
  'delete-columns': 'deleteColumns', 'delete-rows': 'deleteRows', 'use-autofilter': 'autoFilter', 'use-pivot': 'pivotTables',
} as const;
const ALLOWABLE: ReadonlySet<string> = new Set(Object.values(ALLOWED));

const filtersOf = ({ filter, tables = [] }: Sheet): readonly AutoFilter[] => [filter, ...tables.map((table) => table.filter)].filter((one) => one !== undefined);
const filters = (sheet: Sheet): readonly FilterColumn[] => filtersOf(sheet).flatMap(({ columns = {} }) => Object.values(columns));

// All columns of a filter have a button, or none.
export function hasButtons({ range, columns = {} }: AutoFilter): boolean {
  const { left = 0, right = 0 } = parseRange(range) ?? {};
  return Object.values(columns).filter(({ hiddenButton }) => hiddenButton).length <= right - left;
}

const OF_SHEETS: readonly (readonly [what: string, has: (sheet: Sheet) => boolean])[] = [
  ['The styles of tables with their stripes', ({ tables }) => tables?.some(({ style }) => style?.name) ?? false],
  ['The formulas of whole table columns and the functions of their totals (those of the cells are)', ({ tables }) =>
    tables?.some(({ columns }) => columns.some(({ formula, totalsFunction, totalsFormula }) => formula ?? totalsFunction ?? totalsFormula)) ?? false],
  ['Some of what the protection of the sheet allows, such as sorting and formatting,', ({ protection }) => protection?.allowed.some((one) => !ALLOWABLE.has(one)) ?? false],
  ['The password of the protection', ({ protection }) => hasPassword(protection?.extra)],
  ['Ranges of a protected sheet that can be changed', ({ protectedRanges }) => Boolean(protectedRanges?.length)],
  ['Filters by days, by icons and by averages', (sheet) => filters(sheet).some((column) => column.type === 'icon' || column.type === 'dynamic' || (column.type === 'values' && Boolean(column.dates?.length)))],
  ['That some columns have no button for their filter', (sheet) => filtersOf(sheet).some((filter) => hasButtons(filter) && Object.values(filter.columns ?? {}).some(({ hiddenButton }) => hiddenButton))],
  ['Slicers', ({ drawings }) => drawings?.some(({ slicer }) => slicer !== undefined) ?? false],
  ['The macros that drawings and buttons start', ({ drawings }) => drawings?.some(({ macro }) => macro !== undefined) ?? false],
  ['What form controls do (they are drawn as they looked last)', ({ drawings }) => drawings?.some(({ control }) => control !== undefined) ?? false],
  ['The dates that small charts in cells go by', ({ sparklines }) => sparklines?.some(({ dates }) => dates) ?? false],
  ['The color of the lines between the cells', ({ view }) => view?.gridColor !== undefined],
  ['Which errors are not to be marked', ({ ignoredErrors }) => Boolean(ignoredErrors?.length)],
  ['That only macros can show the sheet again', ({ state }) => state === 'veryHidden'],
  ['The picture behind the sheet', ({ background }) => background !== undefined],
];

// Of Excel, whose way to check them is another one.
const hasPassword = (extra: string | undefined): boolean => parseKept(extra ?? '').some(({ name, attributes }) => !/^(table:|office:)/.test(name) && Object.keys(attributes).some((one) => /^(workbook)?(password|hashValue)$/i.test(one)));

export function tellLosses({ sheets, names, protection, externals }: Workbook, onWarning: (warning: Warning) => void): void {
  const tell = (what: string, where?: string): void => { onWarning({ message: `${what} cannot be written in this format`, ...(where !== undefined && { where }) }); };
  for (const sheet of sheets) for (const [what, has] of OF_SHEETS) if (has(sheet)) tell(what, sheet.name);
  if (names.some(({ comment }) => comment)) tell('Comments of defined names');
  if (names.some(({ macro }) => macro)) tell('Names of macros');
  if (names.some(({ name }) => /^_xlnm\.(?!Print_(Area|Titles)$|_FilterDatabase$)/i.test(name))) tell('The names that Excel gives to ranges, such as those of its database functions,');
  if (externals?.some(({ kind = 'book', names: own }) => kind === 'book' && own?.length)) tell('Names in other workbooks');
  if (hasPassword(protection?.extra)) tell('The password that protects the structure of the workbook');
}
