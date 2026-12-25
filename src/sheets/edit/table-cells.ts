// Tables and the cells they lie over: the names of the columns are in the header, calculated columns have their formula in
// every row, what sums a column up is in the row of totals, and a table grows with what is typed beside it.
import { applyAll, type Op } from '../../core/document/op.ts';
import { compareText, sameText } from '../formula/coerce.ts';
import { parseTable } from '../formula/parse.ts';
import { copyFormula } from '../formula/rewrite.ts';
import { rewrite } from '../formula/tokens.ts';
import type { CellRange } from '../grid.ts';
import { plainValue } from '../layout/environment.ts';
import type { Cell, Sheet, SheetTable, Workbook } from '../model.ts';
import { formatValue } from '../number/format.ts';
import { intersection, parseRange, rangeName, sameName } from '../refs.ts';
import { cellWith, isIn, putCells, type CellChange, type Place, type SheetCommand } from './selection.ts';
import { textsIn } from './texts.ts';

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

export const tableAt = (sheet: Pick<Sheet, 'tables'>, { row, column }: Place): TableHere | undefined =>
  tablesOf(sheet).find(({ range }) => isIn(range, row, column));

// ---- columns ----

// Names of columns, of which no two are the same: 'Price', 'Price2', and 'Column1' for one that has none.
export class Names {
  readonly #taken: Set<string>;
  readonly #numbers = new Map<string, number>();

  constructor(taken: readonly string[] = []) {
    this.#taken = new Set(taken.map((name) => name.toLowerCase()));
  }

  take(wanted: string): string {
    const base = wanted.trim() === '' ? 'Column' : wanted;
    let number = this.#numbers.get(base) ?? 1, name = base === wanted ? wanted : `${base}${number}`;
    while (this.#taken.has(name.toLowerCase())) name = `${base}${++number}`;
    this.#numbers.set(base, number);
    this.#taken.add(name.toLowerCase());
    return name;
  }
}

// For a table, whose name nothing else in the workbook may have: 'Table1', 'Table2', or 'Sales4' where 'Sales3' is taken.
export function freeTableName(
  { sheets, names }: Pick<Workbook, 'sheets' | 'names'>, wanted = 'Table1', also: readonly string[] = [],
): string {
  const taken = [...sheets.flatMap(({ tables = [] }) => tables), ...names].map(({ name }) => name).concat(also);
  const base = wanted.replace(/\d+$/, '');
  let name = wanted;
  for (let n = Number(wanted.slice(base.length)) || 1; taken.some((other) => sameText(other, name));) name = `${base}${++n}`;
  return name;
}

// The names that columns get from the cells of a header, which has text, no gaps, and nothing twice.
export function namesFrom(sheet: Pick<Sheet, 'grid'>, row: number, left: number, right: number): string[] {
  const texts = Array.from({ length: right - left + 1 }, (_, i) => textAt(sheet, row, left + i)), names = new Names();
  const given = texts.map((text) => (text.trim() === '' ? undefined : names.take(text)));
  return given.map((name) => name ?? names.take(''));
}

function textAt({ grid }: Pick<Sheet, 'grid'>, row: number, column: number): string {
  const cell = grid.cell(row, column);
  return formatValue(plainValue(cell?.value), cell?.format?.number).text;
}

export function headerCells(sheet: Sheet, { table, range }: Pick<TableHere, 'table' | 'range'>): CellChange[] {
  if (table.header === false) return [];
  return table.columns.flatMap(({ name }, i): CellChange[] => {
    const cell = sheet.grid.cell(range.top, range.left + i);
    return cell?.value === name && cell.formula === undefined
      ? []
      : [[range.top, range.left + i, { value: name, ...(cell?.format && { format: cell.format }) }]];
  });
}

// A calculated column's formula is as it is in the first row of the data.
export const formulaIn = ({ data }: Pick<TableHere, 'data'>, formula: string, row: number): string =>
  copyFormula(formula, row - data.top, 0);

export function calculatedCells(sheet: Sheet, here: TableHere, top: number, bottom: number): CellChange[] {
  return here.table.columns.flatMap(({ formula }, i): CellChange[] => {
    if (formula === undefined) return [];
    const column = here.range.left + i;
    return Array.from({ length: Math.max(0, bottom - top + 1) }, (_, k): CellChange => {
      const row = top + k;
      return [row, column, cellWith(sheet, row, column, { formula: formulaIn(here, formula, row) }, sheet.grid.cell(row, column)?.format)];
    });
  });
}

// ---- totals ----

const TOTALS = { average: 101, countNums: 102, count: 103, max: 104, min: 105, stdDev: 107, sum: 109, var: 110 } as const;
export type TableTotal = keyof typeof TOTALS | 'none' | 'custom';
type Column = SheetTable['columns'][number];

const isTotal = (name: string | undefined): name is keyof typeof TOTALS => name !== undefined && Object.hasOwn(TOTALS, name);

// What a column has in the row of totals.
export const totalIn = ({ name: table }: Pick<SheetTable, 'name'>, column: Omit<Column, 'formats'>): Pick<Cell, 'value' | 'formula'> => {
  const { name, totalsFunction: what, totalsLabel, totalsFormula } = column;
  const formula = isTotal(what) ? `SUBTOTAL(${TOTALS[what]},${table}[${escaped(name)}])` : what === 'custom' ? totalsFormula : undefined;
  return formula !== undefined ? { formula } : totalsLabel !== undefined ? { value: totalsLabel } : {};
};

// And the other way round: what a column says of it, as it is there now. So it comes back when the row does.
function followTotals(index: number, sheet: Sheet, here: TableHere): Op[] {
  const { table, range } = here, row = range.bottom;
  if (!table.totals) return [];
  return table.columns.flatMap((column, i) => {
    const { formula, value } = sheet.grid.cell(row, range.left + i) ?? {}, said = totalIn(table, column);
    if (formula === said.formula && (formula !== undefined || value === said.value)) return [];
    const known = formula === undefined ? undefined : (Object.keys(TOTALS) as (keyof typeof TOTALS)[])
      .find((name) => sameText(formula, totalIn(table, { name: column.name, totalsFunction: name }).formula!));
    const label = formula === undefined ? textAt(sheet, row, range.left + i) : '';
    const now = {
      totalsFunction: known ?? (formula === undefined ? undefined : 'custom'), totalsLabel: label || undefined,
      totalsFormula: known ? undefined : formula,
    };
    return (Object.keys(now) as (keyof typeof now)[]).filter((key) => now[key] !== column[key])
      .map((key) => ({ path: [...pathOf(index, here), 'columns', i, key], set: now[key] }));
  });
}

// ---- after typing ----

// What follows from an entry in a cell: a header renames its column, a table takes in the row or column beside it, and a
// formula fills an empty column. `workbook` already has the entry.
export function followEntry(workbook: Workbook, index: number, { row, column }: Place): Op[] {
  const sheet = workbook.sheets[index]!, cell = sheet.grid.cell(row, column), here = tableAt(sheet, { row, column });
  if (here) {
    if (row < here.data.top || row > here.data.bottom) return followTables(workbook, index);
    return cell?.formula !== undefined ? fillColumn(index, sheet, here, column, row) : [];
  }
  if (!cell || (cell.value === undefined && cell.formula === undefined)) return [];
  const below = row > 0 ? tableAt(sheet, { row: row - 1, column }) : undefined;
  const beside = column > 0 ? tableAt(sheet, { row, column: column - 1 }) : undefined;
  const entry = { top: row, left: column, bottom: row, right: column };
  if (below && !below.table.totals && isFree(sheet, { ...below.range, top: row, bottom: row }, entry)) {
    return growDown(index, sheet, below, row);
  }
  if (!beside || !isFree(sheet, { ...beside.range, left: column, right: column }, entry)) return [];
  const grown = growRight(index, sheet, beside, row, column);
  return [...grown, ...followTables(applyAll(workbook, grown), index)]; // it may be a total
}

// After anything else that may have written over headers and totals: the columns are called what is there now, and say what
// sums them up now.
export function followTables(workbook: Workbook, index: number): Op[] {
  const ops: Op[] = [];
  let book = workbook;
  const here = (item: number): TableHere => tablesOf(book.sheets[index]!).find((one) => one.item === item)!;
  const follow = (next: readonly Op[]): void => {
    ops.push(...next);
    book = applyAll(book, next);
  };
  for (const { item, table, range } of tablesOf(workbook.sheets[index]!)) {
    for (const [i, { name }] of table.header === false ? [] : table.columns.entries()) {
      const now = book.sheets[index]!, cell = now.grid.cell(range.top, range.left + i);
      if (cell?.value !== name || cell.formula !== undefined) {
        follow(renameColumn(book, index, here(item), i, textAt(now, range.top, range.left + i)));
      }
    }
    follow(followTotals(index, book.sheets[index]!, here(item)));
  }
  return ops;
}

// What a command has done, with what follows from it for tables.
export const withTables = (workbook: Workbook, index: number, { ops, selection }: SheetCommand): SheetCommand => ({
  ops: ops.length && workbook.sheets[index]!.tables?.length ? [...ops, ...followTables(applyAll(workbook, ops), index)] : ops,
  selection,
});

// The same after pasting into an area, beside which a table may be.
export function followPaste(workbook: Workbook, index: number, area: CellRange): Op[] {
  const sheet = workbook.sheets[index]!;
  const above = area.top > 0
    ? tablesOf(sheet).find(({ range }) => range.bottom === area.top - 1 && area.left >= range.left && area.right <= range.right)
    : undefined;
  if (above && !above.table.totals && isFree(sheet, { ...above.range, top: area.top, bottom: area.bottom }, area)) {
    return growDown(index, sheet, above, area.bottom);
  }
  return followTables(workbook, index);
}

const isFree = (sheet: Sheet, range: CellRange, except: CellRange): boolean => {
  for (const [row, column, cell] of sheet.grid.cells(range)) {
    if (!isIn(except, row, column) && (cell.value !== undefined || cell.formula !== undefined)) return false;
  }
  // There are no merged cells in a table.
  const taken = [...tablesOf(sheet).map((other) => other.range), ...(sheet.merges ?? []).flatMap((merge) => parseRange(merge) ?? [])];
  return !taken.some((other) => intersection(other, range));
};

const pathOf = (index: number, { item }: Pick<TableHere, 'item'>): (string | number)[] => ['sheets', index, 'tables', item];

export function setTableRange(index: number, here: TableHere, range: CellRange): Op[] {
  const path = pathOf(index, here), { table } = here, name = rangeName(range);
  const filtered = rangeName({ ...range, bottom: range.bottom - (table.totals ? 1 : 0) });
  return [{ path: [...path, 'range'], set: name }, ...(table.filter ? [{ path: [...path, 'filter', 'range'], set: filtered }] : [])];
}

function growDown(index: number, sheet: Sheet, here: TableHere, bottom: number): Op[] {
  const range = { ...here.range, bottom };
  const filled = calculatedCells(sheet, here, here.range.bottom + 1, bottom).filter(([r, c]) => !hasContent(sheet, r, c));
  return [...setTableRange(index, here, range), ...putCells(index, sheet, filled)];
}

function growRight(index: number, sheet: Sheet, here: TableHere, row: number, column: number): Op[] {
  const taken = here.table.columns.map(({ name }) => name), isHeader = here.table.header !== false && row === here.range.top;
  const name = new Names(taken).take(isHeader ? textAt(sheet, row, column) : ''), range = { ...here.range, right: column };
  const grown: TableHere = {
    ...here, range, data: { ...here.data, right: column },
    table: { ...here.table, columns: [...here.table.columns, { name }] },
  };
  const isFormula = sheet.grid.cell(row, column)?.formula !== undefined && row >= here.data.top && row <= here.data.bottom;
  return [
    ...setTableRange(index, here, range), { path: [...pathOf(index, here), 'columns'], at: taken.length, remove: 0, insert: [{ name }] },
    ...putCells(index, sheet, headerCells(sheet, grown)), ...(isFormula ? fillColumn(index, sheet, grown, column, row) : []),
  ];
}

const hasContent = ({ grid }: Sheet, row: number, column: number): boolean => {
  const cell = grid.cell(row, column);
  return cell?.value !== undefined || cell?.formula !== undefined;
};

// A formula in a column that is otherwise empty is for the whole column.
function fillColumn(index: number, sheet: Sheet, here: TableHere, column: number, row: number): Op[] {
  const { data } = here, { formula, dynamic, array } = sheet.grid.cell(row, column)!, item = column - here.range.left;
  if (
    formula === undefined || dynamic || array !== undefined || here.table.columns[item]?.formula !== undefined ||
    !isAlone(sheet, { ...data, left: column, right: column }, row)
  ) return [];
  const first = copyFormula(formula, data.top - row, 0), format = sheet.grid.cell(row, column)!.format;
  const cells = Array.from({ length: data.bottom - data.top + 1 }, (_, i): CellChange => {
    const own = sheet.grid.cell(data.top + i, column)?.format ?? format;
    return [data.top + i, column, { formula: copyFormula(first, i, 0), ...(own && { format: own }) }];
  });
  return [{ path: [...pathOf(index, here), 'columns', item, 'formula'], set: first }, ...putCells(index, sheet, cells)];
}

const isAlone = (sheet: Sheet, range: CellRange, row: number): boolean => {
  for (const [at, , cell] of sheet.grid.cells(range)) {
    if (at !== row && (cell.value !== undefined || cell.formula !== undefined)) return false;
  }
  return true;
};

// ---- names in formulas ----

// Gives a column another name, in the header and in all formulas that call it.
function renameColumn(workbook: Workbook, index: number, here: TableHere, item: number, wanted: string): Op[] {
  const { table, range } = here, old = table.columns[item]!.name;
  const others = table.columns.flatMap(({ name }, i) => (i === item ? [] : [name]));
  const name = new Names(others).take(wanted), sheet = workbook.sheets[index]!;
  const renamed: SheetTable = { ...table, columns: table.columns.with(item, { ...table.columns[item]!, name }) };
  const header = putCells(index, sheet, headerCells(sheet, { table: renamed, range }));
  if (name === old) return header;
  return [
    { path: [...pathOf(index, here), 'columns', item, 'name'], set: name }, ...header,
    ...(compareText(name, old) === 0 ? [] : rewriteFormulas(workbook, (formula, at) => {
      const isInside = at.sheet === index && ((at.row !== undefined && isIn(range, at.row, at.column)) || at.table === here.item);
      return rewrite(formula, ({ type, text }) => {
        if (type !== 'table') return text;
        const { table: called } = parseTable(text);
        if (called === undefined ? !isInside : !sameName(called, table.name)) return text;
        const start = text.indexOf('['), now = escaped(name), before = escaped(old).toLowerCase();
        // Between brackets, or behind an @ without them if it is a simple name.
        return text.slice(0, start) + text.slice(start).replace(/([[@])((?:[^[\]'@]|'.)+)(?=\])/g, (all, mark: string, part: string) =>
          (part.toLowerCase() !== before ? all : mark === '@' && !/^[\p{L}\p{N}_.]+$/u.test(name) ? `@[${now}]` : mark + now));
      });
    })),
  ];
}

export const escaped = (name: string): string => name.replace(/[[\]#'@]/g, "'$&");

// Where a formula is: in a cell, or in something else of a sheet or of the workbook.
export interface FormulaPlace {
  readonly sheet?: number;
  readonly row?: number;
  readonly column: number;
  readonly table?: number;                 // it is a formula of this table's columns
}

// Changes formulas wherever there are any.
export function rewriteFormulas(workbook: Workbook, change: (formula: string, at: FormulaPlace) => string): Op[] {
  const ops: Op[] = [];
  for (const { path, text, kind } of textsIn(workbook, [])) {
    if (kind !== 'formula' && kind !== 'name' && kind !== 'relative') continue;
    const [first, sheet, list, item] = path as (string | number)[], at = first === 'sheets' ? { sheet: sheet as number } : {};
    const now = change(text, { column: -1, ...at, ...(list === 'tables' && { table: item as number }) });
    if (now !== text) ops.push({ path, set: now });
  }
  workbook.sheets.forEach((sheet, index) => {
    const cells: CellChange[] = [];
    sheet.grid.eachFormula((row, column, cell) => {
      const now = cell.formula === undefined ? undefined : change(cell.formula, { sheet: index, row, column });
      if (now !== undefined && now !== cell.formula) cells.push([row, column, { ...cell, formula: now }]);
    });
    ops.push(...putCells(index, sheet, cells));
  });
  return ops;
}
