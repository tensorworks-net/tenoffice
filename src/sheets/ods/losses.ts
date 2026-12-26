// What a workbook has that OpenDocument has no way to say. Whoever saves one is told what the file will not have, each kind
// of thing once for each sheet. What only becomes something like it says so where it is written.
import type { Warning } from '../../core/document/document.ts';
import { parseKept } from '../../core/odf/kept.ts';
import type { FilterColumn, Sheet, Workbook } from '../model.ts';

// What a protected sheet may still allow, in the names of the file and ours. For all else there is no name.
export const ALLOWED = {
  'select-protected-cells': 'selectLockedCells', 'select-unprotected-cells': 'selectUnlockedCells', 'insert-columns': 'insertColumns', 'insert-rows': 'insertRows',
  'delete-columns': 'deleteColumns', 'delete-rows': 'deleteRows', 'use-autofilter': 'autoFilter', 'use-pivot': 'pivotTables',
} as const;
const ALLOWABLE: ReadonlySet<string> = new Set(Object.values(ALLOWED));

const filters = ({ filter, tables = [] }: Sheet): readonly FilterColumn[] => [filter, ...tables.map((table) => table.filter)].flatMap((one) => Object.values(one?.columns ?? {}));

const OF_SHEETS: readonly (readonly [what: string, has: (sheet: Sheet) => boolean])[] = [
  ['The styles of tables with their stripes', ({ tables }) => tables?.some(({ style }) => style?.name) ?? false],
  ['The formulas of whole table columns and the functions of their totals (those of the cells are)', ({ tables }) =>
    tables?.some(({ columns }) => columns.some(({ formula, totalsFunction, totalsFormula }) => formula ?? totalsFunction ?? totalsFormula)) ?? false],
  ['Some of what the protection of the sheet allows, such as sorting and formatting,', ({ protection }) => protection?.allowed.some((one) => !ALLOWABLE.has(one)) ?? false],
  ['The password of the protection', ({ protection }) => hasPassword(protection?.extra)],
  ['Ranges of a protected sheet that can be changed', ({ protectedRanges }) => Boolean(protectedRanges?.length)],
  ['Filters by days, by icons and by averages', (sheet) => filters(sheet).some((column) => column.type === 'icon' || column.type === 'dynamic' || (column.type === 'values' && Boolean(column.dates?.length)))],
  ['Slicers', ({ slicers }) => slicers !== undefined],
  ['The picture behind the sheet', ({ background }) => background !== undefined],
];

// Of Excel, whose way to check them is another one.
const hasPassword = (extra: string | undefined): boolean => parseKept(extra ?? '').some(({ name, attributes }) => !/^(table:|office:)/.test(name) && Object.keys(attributes).some((one) => /^(workbook)?(password|hashValue)$/i.test(one)));

export function tellLosses({ sheets, names, protection }: Workbook, onWarning: (warning: Warning) => void): void {
  const tell = (what: string, where?: string): void => { onWarning({ message: `${what} cannot be written in this format`, ...(where !== undefined && { where }) }); };
  for (const sheet of sheets) for (const [what, has] of OF_SHEETS) if (has(sheet)) tell(what, sheet.name);
  if (names.some(({ comment }) => comment)) tell('Comments of defined names');
  if (hasPassword(protection?.extra)) tell('The password that protects the structure of the workbook');
}
