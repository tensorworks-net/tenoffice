// Tables: where their parts are, and what sums their columns up.
import type { CellRange } from './grid.ts';
import type { Cell, Sheet, SheetTable } from './model.ts';
import { parseRange } from './refs.ts';

export interface TableHere {
  readonly item: number;                   // in the sheet's list
  readonly table: SheetTable;
  readonly range: CellRange;
  readonly data: CellRange;                // without header and totals. Its bottom is above its top if it has no rows
}

export const tablesOf = ({ tables = [] }: Pick<Sheet, 'tables'>): TableHere[] => tables.flatMap((table, item): TableHere[] => {
  const range = parseRange(table.range);
  return range
    ? [{
      item, table, range,
      data: { ...range, top: range.top + (table.header === false ? 0 : 1), bottom: range.bottom - (table.totals ? 1 : 0) },
    }]
    : [];
});

// ---- totals ----

// The numbers that SUBTOTAL has for them. All leave hidden rows out.
export const TOTALS = { average: 101, countNums: 102, count: 103, max: 104, min: 105, stdDev: 107, sum: 109, var: 110 } as const;
export type TotalFunction = keyof typeof TOTALS;

const isTotal = (name: string | undefined): name is TotalFunction => name !== undefined && Object.hasOwn(TOTALS, name);

// What a column has in the row of totals.
export const totalIn = (
  { name: table }: Pick<SheetTable, 'name'>,
  column: Omit<SheetTable['columns'][number], 'formats'>,
): Pick<Cell, 'value' | 'formula'> => {
  const { name, totalsFunction: what, totalsLabel, totalsFormula } = column;
  const formula = isTotal(what)
    ? `SUBTOTAL(${TOTALS[what]},${table}[${escaped(name)}])`
    : what === 'custom'
      ? totalsFormula
      : undefined;
  return formula !== undefined ? { formula } : totalsLabel !== undefined ? { value: totalsLabel } : {};
};

// A column's name as formulas have it in brackets.
export const escaped = (name: string): string => name.replace(/[[\]#'@]/g, "'$&");

// '[@Price]' and 'Sales[@Price]' are how people see Sales[[#This Row],[Price]]. `table` is the one the formula is in.
export function fullReference(text: string, table: string | undefined): string {
  const open = text.indexOf('['), name = text.slice(0, open) || table || '', inner = text.slice(open + 1, -1);
  if (!inner.startsWith('@')) return text;
  const column = inner.slice(1).trim();
  if (!column) return `${name}[#This Row]`;
  return `${name}[[#This Row],${column[0] === '[' ? column : `[${column}]`}]`;
}
