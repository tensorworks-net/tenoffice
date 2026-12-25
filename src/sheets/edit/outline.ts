// Groups of rows and columns that can be folded away, and rows with subtotals between them.
import { applyAll, chain, type Op } from '../../core/document/op.ts';
import { setProps } from '../../core/document/patch.ts';
import { formatOf, internFormat } from '../format.ts';
import { sameText } from '../formula/coerce.ts';
import { MAX_COLUMNS, type CellRange } from '../grid.ts';
import { plainValue } from '../layout/environment.ts';
import { outlineGroups, type OutlineGroup } from '../layout/headings.ts';
import type { Scalar, Sheet, Workbook } from '../model.ts';
import { columnName, intersection } from '../refs.ts';
import { changedFormat } from './formats.ts';
import { changeLines, infoAt, limitOf, linesIn, type Axis, type Lines } from './lines.ts';
import { hasMerges } from './merges.ts';
import {
  cellWith, isIn, isOneCell, nothing, putCells, select, selected, usedPart, valuesOf, type CellChange, type EditContext, type SheetCommand,
  type SheetSelection,
} from './selection.ts';
import { deleteLines, insertLines } from './structure.ts';
import { tablesOf } from './table-cells.ts';

const DEEPEST = 7;

// One level deeper, or less deep. A group that is folded away is unfolded when it goes.
export function groupLines(workbook: Workbook, selection: SheetSelection, axis: Axis, by: 1 | -1 = 1): SheetCommand {
  const { index, sheet, ranges } = selected(workbook, selection);
  const ops = linesIn(axis, ranges).flatMap((lines) => changeLines(index, sheet.grid, axis, lines, ({ level = 0, hidden }) => {
    const next = Math.min(DEEPEST, Math.max(0, level + by));
    return { level: next || null, ...(by < 0 && level === 1 && hidden && { hidden: null }) };
  }));
  return chain(
    workbook, selection, () => ({ ops, selection }),
    (book) => ({ ops: withoutButtons(index, book.sheets[index]!, axis), selection }),
  );
}

// `collapsed` belongs to the line behind a group. Where there is no group any more it means nothing.
function withoutButtons(index: number, sheet: Sheet, axis: Axis): Op[] {
  const buttons = new Set(outlineGroups(sheet, axis, 0, limitOf(axis)).map(({ button }) => button));
  return (axis === 'rows' ? sheet.grid.rowInfos : sheet.grid.columnInfos).flatMap(({ at, count, info }) =>
    (info.collapsed && !buttons.has(at) ? changeLines(index, sheet.grid, axis, [at, at + count - 1], () => ({ collapsed: null })) : []));
}

// All groups go that begin among the selected lines, or in the whole sheet if only one cell is selected.
export function clearOutline(workbook: Workbook, selection: SheetSelection, axes: readonly Axis[] = ['rows', 'columns']): SheetCommand {
  const { index, sheet, ranges: [range] } = selected(workbook, selection);
  const isAll = isOneCell(range!);
  return { ops: axes.flatMap((axis) => (isAll ? [[0, limitOf(axis) - 1] as const] : linesIn(axis, [range!])).flatMap((lines) =>
    changeLines(index, sheet.grid, axis, lines, ({ level, hidden }) =>
      ({ collapsed: null, ...(level && { level: null, ...(hidden && { hidden: null }) }) })))), selection };
}

// Folds a group away or unfolds it: the button beside it. Groups within it that were folded stay so.
export function foldGroup(
  workbook: Workbook, selection: SheetSelection, axis: Axis, { level, from, to, button }: Omit<OutlineGroup, 'collapsed'>,
  fold: boolean,
): SheetCommand {
  const { index, sheet } = selected(workbook, selection), { grid } = sheet;
  const inside = fold ? [] : outlineGroups(sheet, axis, from, to).filter((one) => one.level > level && one.from >= from && one.to <= to);
  const folded = inside.filter(({ button: own }) => infoAt(grid, axis, own)?.collapsed);
  return {
    ops: [
      ...shown(index, sheet, axis, [from, to], (line) => !fold && !folded.some((group) => line >= group.from && line <= group.to)),
      ...buttonOps(index, sheet, axis, button, fold),
    ],
    selection,
  };
}

// Shows this many levels of the outline: what the buttons 1, 2, 3 do. 1 is only what is in no group.
export function showLevels(workbook: Workbook, selection: SheetSelection, axis: Axis, levels: number): SheetCommand {
  const { index, sheet } = selected(workbook, selection), infos = axis === 'rows' ? sheet.grid.rowInfos : sheet.grid.columnInfos;
  const buttons = new Map<number, boolean>();
  for (const { level, button } of outlineGroups(sheet, axis, 0, limitOf(axis))) {
    buttons.set(button, buttons.get(button) === true || level >= levels);
  }
  return {
    ops: [
      ...infos.filter(({ info }) => info.level).flatMap(({ at, count }) =>
        changeLines(index, sheet.grid, axis, [at, at + count - 1], ({ level }) => ({ hidden: level! >= levels || null }))),
      ...[...buttons].flatMap(([button, fold]) => buttonOps(index, sheet, axis, button, fold)),
    ],
    selection,
  };
}

const buttonOps = (index: number, { grid }: Sheet, axis: Axis, button: number, fold: boolean): Op[] =>
  (button < 0 || button >= limitOf(axis) ? [] : changeLines(index, grid, axis, [button, button], () => ({ collapsed: fold || null })));

function shown(index: number, { grid }: Sheet, axis: Axis, [from, to]: Lines, isShown: (line: number) => boolean): Op[] {
  const ops: Op[] = [];
  for (let start = from, line = from; line <= to; line++) {
    if (line < to && isShown(line + 1) === isShown(start)) continue;
    ops.push(...changeLines(index, grid, axis, [start, line], () => ({ hidden: !isShown(start) || null })));
    start = line + 1;
  }
  return ops;
}

// ---- subtotals ----

const FUNCTIONS = {
  average: 1, countNumbers: 2, count: 3, max: 4, min: 5, product: 6, stdev: 7, stdevp: 8, sum: 9, var: 10, varp: 11,
} as const;
export type SubtotalFunction = keyof typeof FUNCTIONS;

export interface SubtotalOptions extends EditContext {
  readonly by: number;                     // the column whose changes begin a new group. The list is best sorted by it
  readonly columns: readonly number[];     // that are summed up
  readonly function?: SubtotalFunction;    // default 'sum'
  readonly header?: boolean;               // default true
  readonly replace?: boolean;              // default true: rows with subtotals that are there already go
  readonly pages?: boolean;                // each group begins on a new page
  readonly label?: (group: string) => string; // 'East' to 'East Total'
  readonly total?: string;                 // 'Grand Total'
}

// Puts a row with subtotals behind each group of the selected list, and one for all at its end. Not in tables or merged cells.
export function addSubtotals(workbook: Workbook, selection: SheetSelection, options: SubtotalOptions): SheetCommand {
  const { by, columns, function: what = 'sum', header = true, replace = true, pages = false } = options;
  const { label = (group) => `${group} Total`, total = 'Grand Total' } = options;
  const { index, sheet, ranges } = selected(workbook, selection), whole = usedPart(sheet, ranges[0]!);
  if (!whole || !columns.length || [by, ...columns].some((column) => !isIn(whole, whole.top, column))) return nothing(selection);
  if (tablesOf(sheet).some(({ range }) => intersection(range, whole)) || hasMerges(workbook, select(index, whole))) {
    return nothing(selection);
  }
  const list = select(index, whole), start = replace ? removeSubtotals(workbook, list) : nothing(list);
  const base = applyAll(workbook, start.ops), range = selected(base, start.selection).ranges[0]!;
  const first = range.top + (header ? 1 : 0);
  const own = base.sheets[index]!, isTotal = totalRow(own, range), values = valuesOf(base, start.ops.length ? { } : options);
  const valueAt = (row: number): Scalar | undefined => values.value(index, row, by) ?? plainValue(own.grid.cell(row, by)?.value);
  const groups: { from: number; to: number; name: string }[] = [];
  for (let row = first; row <= range.bottom; row++) {
    if (isTotal(row)) continue;
    const value = valueAt(row), name = value === undefined ? '' : typeof value === 'object' ? value.error : String(value);
    const last = groups.at(-1);
    if (last && last.to === row - 1 && sameText(last.name, name)) last.to = row;
    else groups.push({ from: row, to: row, name });
  }
  if (!groups.length) return nothing(selection);
  const inserted = groups.length, bottom = range.bottom + inserted + 1;
  const formula = (column: number, from: number, to: number): string =>
    `SUBTOTAL(${FUNCTIONS[what]},${columnName(column)}${from + 1}:${columnName(column)}${to + 1})`;
  const rowOf = (sheetNow: Sheet, row: number, text: string, from: number, to: number): CellChange[] => [
    [row, by, cellWith(sheetNow, row, by, { value: text }, bolder(sheetNow, row, by))],
    ...columns.map((column): CellChange => [
      row, column, cellWith(sheetNow, row, column, { formula: formula(column, from, to) }, bolder(sheetNow, row, column)),
    ]),
  ];
  const { ops } = chain(base, selection,
    ...groups.toReversed().map(({ to }) => (book: Workbook) => insertLines(book, rows(index, to + 1, 1), 'rows')),
    (book) => insertLines(book, rows(index, bottom, 1), 'rows'),
    (book) => {
      const now = book.sheets[index]!;
      const cells = groups.flatMap(({ from, to, name }, i) => rowOf(now, to + i + 1, label(name), from + i, to + i));
      return { ops: putCells(index, now, [...cells, ...rowOf(now, bottom, total, first, bottom - 1)]), selection };
    },
    (book) => {
      // What a group has goes one level deeper, twice the first time, for the groups are in that of the grand total.
      const now = book.sheets[index]!, news = new Set(groups.map(({ to }, i) => to + i + 1));
      const isFirst = outlineGroups(now, 'rows', first, bottom).length === 0;
      const levels = linesFrom(first, bottom - 1, (row) => {
        if (isFirst) return news.has(row) ? 1 : 2;
        if (news.has(row)) return levelOf(now, row - 1);
        const before = groups.filter(({ to }, i) => to + i + 1 < row).length;
        return levelOf(now, row) + (isTotal(row - before) ? 0 : 1);
      });
      return { ops: levels.flatMap(([lines, level]) =>
        changeLines(index, now.grid, 'rows', lines, () => ({ level: Math.min(DEEPEST, level) }))), selection };
    },
    (book) => {
      if (!pages) return nothing(selection);
      const breaks = new Set([...(book.sheets[index]!.page?.rowBreaks ?? []), ...groups.slice(0, -1).map(({ to }, i) => to + i + 2)]);
      return { ops: setProps(book, ['sheets', index, 'page'], { rowBreaks: [...breaks].sort((a, b) => a - b) }), selection };
    });
  return { ops: [...start.ops, ...ops], selection: select(index, { ...range, bottom }) };
}

const levelOf = ({ grid }: Sheet, row: number): number => grid.row(row)?.level ?? 0;
const rows = (index: number, top: number, count: number): SheetSelection =>
  select(index, { top, bottom: top + count - 1, left: 0, right: MAX_COLUMNS - 1 });
const bolder = (sheet: Sheet, row: number, column: number) =>
  internFormat(changedFormat(formatOf(sheet, row, column), { font: { bold: true } }) ?? {});

function linesFrom(first: number, last: number, valueOf: (line: number) => number): (readonly [Lines, number])[] {
  const result: (readonly [Lines, number])[] = [];
  for (let start = first, line = first; line <= last; line++) {
    if (line < last && valueOf(line + 1) === valueOf(start)) continue;
    result.push([[start, line], valueOf(start)]);
    start = line + 1;
  }
  return result;
}

// A row of subtotals is one that has a formula with SUBTOTAL of cells of the same column.
function totalRow({ grid }: Sheet, range: CellRange): (row: number) => boolean {
  const found = new Set<number>();
  grid.eachFormula((row, column, { formula }) => {
    if (formula && isIn(range, row, column) && /^SUBTOTAL\(\d+,\s*([A-Z]+)\d+:\1\d+\)$/i.test(formula)) found.add(row);
  });
  return (row) => found.has(row);
}

export function removeSubtotals(workbook: Workbook, selection: SheetSelection): SheetCommand {
  const { index, sheet, ranges: [range] } = selected(workbook, selection), isTotal = totalRow(sheet, range!), gone: CellRange[] = [];
  for (let row = range!.top; row <= Math.min(range!.bottom, sheet.grid.used?.bottom ?? -1); row++) {
    if (isTotal(row)) gone.push({ top: row, bottom: row, left: 0, right: MAX_COLUMNS - 1 });
  }
  if (!gone.length) return nothing(selection);
  const left = select(index, { ...range!, bottom: Math.max(range!.top, range!.bottom - gone.length) });
  const { ops } = chain(workbook, left,
    (book) => deleteLines(book, select(index, gone), 'rows'), (book) => clearOutline(book, left, ['rows']));
  return { ops, selection: left };
}
