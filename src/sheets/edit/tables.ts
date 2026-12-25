// Tables: made from a list, larger and smaller, with totals, and turned back into plain cells.
import { applyAll, chain, type Op } from '../../core/document/op.ts';
import { newId } from '../../core/document/patch.ts';
import { formatOf, internFormat, mergeFormat } from '../format.ts';
import { tableArea } from '../formula/compile.ts';
import { parseTable } from '../formula/parse.ts';
import { rewrite } from '../formula/tokens.ts';
import { MAX_ROWS, type CellRange } from '../grid.ts';
import { tableFormats } from '../layout/styles/tables.ts';
import type { Sheet, SheetTable, Workbook } from '../model.ts';
import { areaName, areaOf, intersection, parseRange, rangeName, sameName } from '../refs.ts';
import { renameInFormula } from '../shift.ts';
import { meets, unmerge } from './attached.ts';
import { readFormula } from './formulas.ts';
import { nameProblem } from './names.ts';
import { regionOf } from './region.ts';
import {
  arraysIn, cellWith, contentOf, heightOf, nothing, putCells, select, selected, valuesOf, widthOf, type CellChange,
  type EditContext, type SheetCommand, type SheetSelection,
} from './selection.ts';
import { insertCells } from './structure.ts';
import {
  calculatedCells, escaped, freeTableName, headerCells, Names, namesFrom, rewriteFormulas, setTableRange, tableAt, tablesOf,
  type TableHere,
} from './table-cells.ts';

export interface NewTable {
  readonly header?: boolean;               // default: if the first row looks like one. Without one, names go above the list
  readonly name?: string;
  readonly style?: string;                 // default: the workbook's
}

const tablePath = (index: number, { item }: Pick<TableHere, 'item'>, ...rest: (string | number)[]): (string | number)[] =>
  ['sheets', index, 'tables', item, ...rest];

// Makes a table of what is selected, or of the list around the active cell. Not over another one or an array formula.
export function createTable(
  workbook: Workbook, selection: SheetSelection, { header, name, style }: NewTable = {}, context: EditContext = {},
): SheetCommand {
  const { index, sheet } = selected(workbook, selection), { range, header: guessed } = regionOf(workbook, selection, context);
  const blocked = [...tablesOf(sheet).map((here) => here.range), ...arraysIn(sheet)];
  if (blocked.some((other) => intersection(other, range)) || (name !== undefined && nameProblem(workbook, name))) return nothing(selection);
  const isNamed = header ?? guessed, isSingle = isNamed && range.top === range.bottom;
  const whole = isNamed && !isSingle ? range : { ...range, bottom: range.bottom + 1 };
  const filter = parseRange(sheet.filter?.range ?? '');
  const cleared: Op[] = [
    ...unmerge(index, sheet, [range]),
    ...(filter && intersection(filter, range) ? [{ path: ['sheets', index, 'filter'], set: undefined }] : []),
  ];
  // Names come in above, and a header alone gets a row.
  const emptied = applyAll(workbook, cleared);
  const room = !isNamed ? roomFor(emptied, index, { ...range, bottom: range.top }, whole)
    : isSingle ? roomFor(emptied, index, { ...range, top: whole.bottom, bottom: whole.bottom })
    : [];
  if (!room) return nothing(selection);
  return chain(workbook, selection,
    () => ({ ops: [...cleared, ...room], selection }),
    (book) => {
      const now = book.sheets[index]!, numbered = Array.from({ length: widthOf(range) }, (_, i) => `Column${i + 1}`);
      const columns = (isNamed ? namesFrom(now, range.top, range.left, range.right) : numbered).map((one) => ({ name: one }));
      const table: SheetTable = {
        id: newId('t'), name: name ?? freeTableName(book), range: rangeName(whole), columns, filter: { range: rangeName(whole) },
        style: { name: style ?? book.defaultTableStyle ?? 'TableStyleMedium2', rowStripes: true },
      };
      return {
        ops: [
          { path: ['sheets', index, 'tables'], at: now.tables?.length ?? 0, remove: 0, insert: [table] },
          ...putCells(index, now, headerCells(now, { table, range: whole })),
        ],
        selection: select(index, whole),
      };
    });
}

// Moves cells down so that these are free, unless all of `area` is. Undefined if that cannot be.
function roomFor(workbook: Workbook, index: number, range: CellRange, area = range): readonly Op[] | undefined {
  if (area.bottom >= MAX_ROWS) return undefined;
  if (isEmpty(workbook.sheets[index]!, area)) return [];
  const { ops } = insertCells(workbook, select(index, range), 'down');
  return ops.length ? ops : undefined;
}
const isEmpty = (sheet: Sheet, range: CellRange): boolean => {
  for (const [, , cell] of sheet.grid.cells(range)) if (cell.value !== undefined || cell.formula !== undefined) return false;
  return !tablesOf(sheet).some((other) => intersection(other.range, range)) && !(sheet.merges ?? []).some((merge) => meets(merge, range));
};

// The table the active cell is in reaches over other cells. Its header stays where it is, and new columns are named.
export function resizeTable(workbook: Workbook, selection: SheetSelection, range: CellRange): SheetCommand {
  const { index, sheet, active } = selected(workbook, selection), here = tableAt(sheet, active);
  if (
    !here || range.top !== here.range.top || !intersection(range, here.range) ||
    heightOf(range) < heightOf(here.range) - (here.data.bottom - here.data.top)
  ) return nothing(selection);
  const others = tablesOf(sheet).filter(({ item }) => item !== here.item).map((other) => other.range), { table } = here;
  if (table.totals || [...others, ...arraysIn(sheet)].some((other) => intersection(other, range))) return nothing(selection);
  const kept = table.columns.map(({ name }) => name)
    .filter((_, i) => here.range.left + i >= range.left && here.range.left + i <= range.right);
  const names = new Names(kept);
  const columns = Array.from({ length: widthOf(range) }, (_, i) => {
    const old = table.columns[range.left + i - here.range.left], cell = sheet.grid.cell(range.top, range.left + i)?.value;
    return old ?? { name: names.take(table.header !== false && typeof cell === 'string' ? cell : '') };
  });
  const grown: TableHere = { ...here, range, data: { ...range, top: here.data.top }, table: { ...table, columns } };
  // Columns come and go at both ends: at the right one first, so that the others are still where they were.
  const before = Math.max(0, here.range.left - range.left), behind = Math.max(0, range.right - here.range.right);
  const lost = Math.max(0, range.left - here.range.left), path = tablePath(index, here, 'columns');
  const ends = [
    { at: lost + kept.length, remove: Math.max(0, here.range.right - range.right), insert: behind ? columns.slice(-behind) : [] },
    { at: 0, remove: lost, insert: columns.slice(0, before) },
  ];
  return {
    ops: [
      ...unmerge(index, sheet, [range]),
      ...setTableRange(index, here, range),
      ...ends.filter(({ remove, insert }) => remove || insert.length).map((end) => ({ path, ...end })),
      ...putCells(index, sheet, [...headerCells(sheet, grown), ...calculatedCells(sheet, grown, here.range.bottom + 1, range.bottom)]),
    ],
    selection,
  };
}

// ---- totals ----

const TOTALS = { average: 101, countNums: 102, count: 103, max: 104, min: 105, stdDev: 107, sum: 109, var: 110 } as const;
export type TableTotal = keyof typeof TOTALS | 'none' | 'custom';

function totalsCells(sheet: Sheet, { table, range }: TableHere, row: number): CellChange[] {
  return table.columns.map(({ name, totalsFunction: what, totalsLabel, totalsFormula }, i) => {
    const column = range.left + i, formula = what === 'custom' ? totalsFormula
      : what && what !== 'none' ? `SUBTOTAL(${TOTALS[what as keyof typeof TOTALS]},${table.name}[${escaped(name)}])`
      : undefined;
    const content = formula !== undefined ? { formula } : totalsLabel !== undefined ? { value: totalsLabel } : {};
    return [row, column, cellWith(sheet, row, column, content, sheet.grid.cell(row, column)?.format)];
  });
}

// A row at the end of the table for sums. What a column had there before comes back.
export function toggleTotals(workbook: Workbook, selection: SheetSelection, context: EditContext = {}): SheetCommand {
  const { index, sheet, active } = selected(workbook, selection), here = tableAt(sheet, active);
  if (!here) return nothing(selection);
  const { table, range, data } = here;
  if (table.totals) {
    const row = Array.from(sheet.grid.cells({ ...range, top: range.bottom }), ([at, column]): CellChange => [at, column, null]);
    return {
      ops: [
        { path: tablePath(index, here, 'totals'), set: undefined },
        { path: tablePath(index, here, 'range'), set: rangeName(data.top > data.bottom ? range : { ...range, bottom: range.bottom - 1 }) },
        ...putCells(index, sheet, row),
      ],
      selection,
    };
  }
  const row = range.bottom + 1, last = table.columns.length - 1, values = valuesOf(workbook, context);
  const isFirst = table.columns.every((column) => column.totalsFunction === undefined && column.totalsLabel === undefined);
  const isNumeric = Array.from({ length: Math.min(1000, heightOf(data)) }, (_, i) => values.value(index, data.top + i, range.right))
    .some((value) => typeof value === 'number');
  const columns = !isFirst ? table.columns : table.columns.map((column, i): SheetTable['columns'][number] =>
    (i === last && last > 0 ? { ...column, totalsFunction: isNumeric ? 'sum' : 'count' }
      : i === 0 ? { ...column, totalsLabel: 'Total' }
      : column));
  const said = [['columns', 0, 'totalsLabel'], ['columns', last, 'totalsFunction']] as const;
  const room = roomFor(workbook, index, { ...range, top: row, bottom: row });
  if (!room) return nothing(selection);
  return chain(workbook, selection,
    () => ({ ops: room, selection }),
    (book) => ({
      ops: [
        { path: tablePath(index, here, 'range'), set: rangeName({ ...range, bottom: row }) },
        { path: tablePath(index, here, 'totals'), set: true },
        ...said.map((path) => ({ path: tablePath(index, here, ...path), set: columns[path[1]]![path[2]] }))
          .filter(({ set }) => isFirst && set !== undefined),
        ...putCells(index, book.sheets[index]!, totalsCells(book.sheets[index]!, { ...here, table: { ...table, columns } }, row)),
      ],
      selection,
    }));
}

// What the active cell in the row of totals shows: a sum or the like, a text, or a formula of one's own.
export function setTotal(
  workbook: Workbook, selection: SheetSelection,
  total: { readonly function: TableTotal } | { readonly label: string } | { readonly formula: string },
  { locale }: Pick<EditContext, 'locale'> = {},
): SheetCommand {
  const { index, sheet, active } = selected(workbook, selection), here = tableAt(sheet, active);
  if (!here?.table.totals || active.row !== here.range.bottom) return nothing(selection);
  let formula: string | undefined;
  try {
    formula = 'formula' in total ? readFormula(total.formula.replace(/^\s*=/, ''), workbook, locale) : undefined;
  } catch {
    return nothing(selection);
  }
  const item = active.column - here.range.left, old = here.table.columns[item]!;
  const said = {
    totalsFunction: formula !== undefined ? 'custom' : 'function' in total && total.function !== 'none' ? total.function : undefined,
    totalsLabel: 'label' in total ? total.label : undefined, totalsFormula: formula,
  };
  const now = Object.fromEntries(Object.entries(said).filter(([, one]) => one !== undefined));
  const columns = here.table.columns.with(item, { name: old.name, ...now });
  return {
    ops: [
      ...Object.entries(said).filter(([key, set]) => set !== old[key as keyof typeof old])
        .map(([key, set]) => ({ path: tablePath(index, here, 'columns', item, key), set })),
      ...putCells(index, sheet, totalsCells(sheet, { ...here, table: { ...here.table, columns } }, active.row).slice(item, item + 1)),
    ],
    selection,
  };
}

// ---- the rest of it ----

export function toggleHeader(workbook: Workbook, selection: SheetSelection): SheetCommand {
  const { index, sheet, active } = selected(workbook, selection), here = tableAt(sheet, active);
  if (!here) return nothing(selection);
  const { table, range } = here, setHeader = (value: false | undefined): Op => ({ path: tablePath(index, here, 'header'), set: value });
  if (table.header !== false) {
    const row = Array.from(sheet.grid.cells({ ...range, bottom: range.top }), ([at, column]): CellChange => [at, column, null]);
    return {
      ops: [
        setHeader(false), { path: tablePath(index, here, 'filter'), set: undefined },
        { path: tablePath(index, here, 'range'), set: rangeName({ ...range, top: range.top + 1 }) },
        ...putCells(index, sheet, row),
      ],
      selection,
    };
  }
  const isAbove = range.top > 0 && isEmpty(sheet, { ...range, top: range.top - 1, bottom: range.top - 1 });
  const whole = isAbove ? { ...range, top: range.top - 1 } : { ...range, bottom: range.bottom + 1 };
  const filter = { range: rangeName({ ...whole, bottom: whole.bottom - (table.totals ? 1 : 0) }) };
  // The table moves down with its cells, and is made one row higher again.
  const alone = { ...workbook, sheets: workbook.sheets.with(index, { ...sheet, tables: sheet.tables!.toSpliced(here.item, 1) }) };
  const room = isAbove ? [] : roomFor(alone, index, { ...range, bottom: range.top }, whole);
  if (!room) return nothing(selection);
  return chain(workbook, selection,
    () => ({ ops: room, selection }),
    ({ sheets: { [index]: now } }) => ({
      ops: [
        setHeader(undefined), { path: tablePath(index, here, 'range'), set: rangeName(whole) },
        { path: tablePath(index, here, 'filter'), set: filter },
        ...putCells(index, now!, headerCells(now!, { table: { ...table, header: true }, range: whole })),
      ],
      selection,
    }));
}

export function setTableStyle(workbook: Workbook, selection: SheetSelection, style: NonNullable<SheetTable['style']>): SheetCommand {
  const { index, sheet, active } = selected(workbook, selection), here = tableAt(sheet, active);
  if (!here) return nothing(selection);
  if (!here.table.style) return { ops: [{ path: tablePath(index, here, 'style'), set: style }], selection };
  return {
    ops: Object.entries(style).filter(([key, value]) => here.table.style![key as keyof typeof style] !== value).map(([key, value]) => ({
      path: tablePath(index, here, 'style', key), set: value === false ? undefined : value,
    })),
    selection,
  };
}

// Formulas follow the name.
export function renameTable(workbook: Workbook, selection: SheetSelection, name: string): SheetCommand {
  const { index, sheet, active } = selected(workbook, selection), here = tableAt(sheet, active);
  if (!here || name === here.table.name || nameProblem(workbook, name, { except: here.table.name })) return nothing(selection);
  return {
    ops: [
      { path: tablePath(index, here, 'name'), set: name },
      ...rewriteFormulas(workbook, (formula) => renameInFormula(formula, here.table.name, name)),
    ],
    selection,
  };
}

// The cells stay as they look, and formulas that called the table name its cells.
export function convertToRange(workbook: Workbook, selection: SheetSelection): SheetCommand {
  const { index, sheet, active } = selected(workbook, selection), here = tableAt(sheet, active);
  if (!here) return nothing(selection);
  const { table, range } = here, looks = tableFormats(workbook, sheet), cells: CellChange[] = [];
  if (looks) {
    for (let row = range.top; row <= range.bottom; row++) {
      for (let column = range.left; column <= range.right; column++) {
        const under = looks(row, column), format = under && internFormat(mergeFormat(under, formatOf(sheet, row, column) ?? {}));
        if (format) cells.push([row, column, { ...contentOf(sheet.grid.cell(row, column)), format }]);
      }
    }
  }
  return chain(workbook, selection,
    () => ({ ops: putCells(index, sheet, cells), selection }),
    (book) => ({ ops: rewriteFormulas(book, (formula, at) => rewrite(formula, ({ type, text }) => {
      if (type !== 'table' && !(type === 'name' && sameName(text, table.name))) return text;
      const node = type === 'name' ? { type: 'table' as const, table: table.name, parts: [] } : parseTable(text);
      const isInside = at.sheet === index && at.row !== undefined && at.row >= range.top && at.row <= range.bottom &&
        at.column >= range.left && at.column <= range.right;
      if (node.table === undefined ? !isInside && at.table !== here.item : !sameName(node.table, table.name)) return text;
      const isRow = node.parts.includes('#This Row'), area = tableArea(node, table, { sheet: index, ...range }, at.row ?? here.data.top);
      if (!area) return '#REF!';
      const { from, to } = areaOf(area, true, at.sheet === index ? undefined : { sheet: sheet.name });
      const prefix = at.sheet === index ? {} : { sheet: { sheet: sheet.name } };
      return areaName({ from: { ...from, fixedRow: !isRow }, ...(to && { to: { ...to, fixedRow: !isRow } }), ...prefix });
    })), selection }),
    () => ({ ops: [{ path: ['sheets', index, 'tables'], at: here.item, remove: 1, insert: [] }], selection }));
}
