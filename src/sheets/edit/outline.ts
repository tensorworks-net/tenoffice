// Groups of rows and columns that can be folded away, and rows with subtotals between them.
import { applyAll, chain, type Op } from '../../core/document/op.ts';
import { setProps } from '../../core/document/patch.ts';
import { formatOf, internFormat } from '../format.ts';
import { sameText } from '../formula/coerce.ts';
import { MAX_COLUMNS, type CellRange } from '../grid.ts';
import { plainValue } from '../layout/environment.ts';
import { outlineGroups, type OutlineGroup } from '../layout/headings.ts';
import type { Scalar, Sheet, Workbook } from '../model.ts';
import { columnName, intersection, parseRange, rangeName } from '../refs.ts';
import { changedFormat } from './formats.ts';
import { isSubtotal } from './formulas.ts';
import { changeLines, infoAt, limitOf, linesIn, seenAs, type Axis, type Lines } from './lines.ts';
import { hasMerges } from './merges.ts';
import {
  cellWith, isIn, isOneCell, nothing, putCells, select, selected, usedPart, valuesOf, type CellChange, type EditContext, type SheetCommand,
  type SheetSelection,
} from './selection.ts';
import { deletePieces, insertPieces } from './structure.ts';
import { tablesOf } from './table-cells.ts';
import { hasCriteria, isFiltered } from './visible.ts';

const DEEPEST = 7;

// One level deeper, or less deep. Ungrouping, unlike clearing the outline, leaves folded rows hidden.
export function groupLines(workbook: Workbook, selection: SheetSelection, axis: Axis, by: 1 | -1 = 1): SheetCommand {
  const { index, sheet, ranges } = selected(workbook, selection);
  const ops = changeLines(index, sheet.grid, axis, linesIn(axis, ranges), ({ level = 0 }) => {
    const next = Math.min(DEEPEST, Math.max(0, level + by));
    return { level: next || null };
  });
  return chain(
    workbook, selection, () => ({ ops, selection }),
    (book) => ({ ops: withoutButtons(index, book.sheets[index]!, axis), selection }),
  );
}

// `collapsed` belongs to the line behind a group. Where there is no group any more it means nothing.
function withoutButtons(index: number, sheet: Sheet, axis: Axis): Op[] {
  const buttons = new Set(outlineGroups(sheet, axis, 0, limitOf(axis)).map(({ button }) => button));
  const lines = (axis === 'rows' ? sheet.grid.rowInfos : sheet.grid.columnInfos).flatMap(({ at, count, info }): Lines[] =>
    (info.collapsed && !buttons.has(at) ? [[at, at + count - 1]] : []));
  return changeLines(index, sheet.grid, axis, lines, () => ({ collapsed: null }));
}

// All groups go that begin among the selected lines, or in the whole sheet if only one cell is selected.
export function clearOutline(workbook: Workbook, selection: SheetSelection, axes: readonly Axis[] = ['rows', 'columns']): SheetCommand {
  const { index, sheet, ranges: [range] } = selected(workbook, selection);
  const isAll = isOneCell(range!);
  return { ops: axes.flatMap((axis) =>
    changeLines(index, sheet.grid, axis, isAll ? [[0, limitOf(axis) - 1]] : linesIn(axis, [range!]), ({ level, hidden }) =>
      ({ collapsed: null, ...(level && { level: null, ...(hidden && { hidden: seenAs(sheet, axis) }) }) }))), selection };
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
      ...buttonOps(index, sheet, axis, new Map([[button, fold]])),
    ],
    selection,
  };
}

// The same for who has no pointer: folds the innermost group around the active cell, or unfolds the outermost that is folded beside it.
// The active cell goes to the button's row or column, for its own is no longer seen, and there the group can be unfolded again.
export function foldHere(workbook: Workbook, selection: SheetSelection, axis: Axis, fold: boolean): SheetCommand {
  const { index, sheet, active } = selected(workbook, selection), line = axis === 'rows' ? active.row : active.column;
  const here = outlineGroups(sheet, axis, line, line).filter(({ from, to, button, collapsed }) =>
    collapsed !== fold && (button === line || (line >= from && line <= to)));
  const group = here.at(fold ? -1 : 0);
  if (!group) return nothing(selection);
  const { ops } = foldGroup(workbook, selection, axis, group, fold), { button } = group;
  if (button < 0 || button >= limitOf(axis)) return { ops, selection };
  const { row, column } = axis === 'rows' ? { row: button, column: active.column } : { row: active.row, column: button };
  return { ops, selection: select(index, { top: row, bottom: row, left: column, right: column }) };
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
      ...changeLines(
        index, sheet.grid, axis, infos.filter(({ info }) => info.level).map(({ at, count }) => [at, at + count - 1]),
        ({ level }) => ({ hidden: level! >= levels || seenAs(sheet, axis) }),
      ),
      ...buttonOps(index, sheet, axis, buttons),
    ],
    selection,
  };
}

const buttonOps = (index: number, { grid }: Sheet, axis: Axis, buttons: ReadonlyMap<number, boolean>): Op[] => {
  const lines = [...buttons.keys()].filter((button) => button >= 0 && button < limitOf(axis)).sort((a, b) => a - b);
  return changeLines(index, grid, axis, lines.map((line) => [line, line]), (_, [line]) => ({ collapsed: buttons.get(line) || null }));
};

function shown(index: number, sheet: Sheet, axis: Axis, [from, to]: Lines, isShown: (line: number) => boolean): Op[] {
  const lines = linesFrom(from, to, isShown);
  return changeLines(index, sheet.grid, axis, lines.keys(), (_, of) => ({ hidden: !lines.get(of) || seenAs(sheet, axis) }));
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
  const filter = own.filter && parseRange(own.filter.range), filtered = own.filter && hasCriteria(own.filter), hidden = isFiltered(own);
  const all: { from: number; to: number; name: string; visible: boolean }[] = [];
  for (let row = first; row <= range.bottom; row++) {
    if (isTotal(row)) continue;
    const value = valueAt(row), name = value === undefined ? '' : typeof value === 'object' ? value.error : String(value);
    const last = all.at(-1);
    if (last && last.to === row - 1 && sameText(last.name, name)) {
      last.to = row;
      last.visible ||= !hidden(row);
    } else all.push({ from: row, to: row, name, visible: !hidden(row) });
  }
  if (!all.length) return nothing(selection);
  // Filtered groups still keep all their detail rows in the formula. A wholly hidden group gets no total of its own.
  const groups = filtered ? all.filter(({ visible }) => visible) : all;
  // Behind each group a row, and one more at the end.
  const end = range.bottom + 1, bottom = end + groups.length, pieces = groups.map(({ to }): Lines => [to + 1, to + 1]);
  const lastTotal = groups.at(-1)?.to === range.bottom;
  if (lastTotal) pieces[pieces.length - 1] = [end, end + 1];
  else pieces.push([end, end]);
  const room = insertPieces(base, index, 'rows', pieces);
  if (!room) return nothing(selection);
  const formula = (column: number, from: number, to: number): string =>
    `SUBTOTAL(${FUNCTIONS[what]},${columnName(column)}${from + 1}:${columnName(column)}${to + 1})`;
  const rowOf = (sheetNow: Sheet, row: number, text: string, from: number, to: number): CellChange[] => [
    [row, by, cellWith(sheetNow, row, by, { value: text }, bolder(sheetNow, row, by))],
    ...columns.map((column): CellChange => [
      row, column, cellWith(sheetNow, row, column, { formula: formula(column, from, to) }, bolder(sheetNow, row, column)),
    ]),
  ];
  const { ops } = chain(base, selection,
    () => ({ ops: room, selection }),
    (book) => {
      const now = book.sheets[index]!;
      const cells = groups.flatMap(({ from, to, name }, i) => rowOf(now, to + i + 1, label(name), from + i, to + i));
      const grand = rowOf(now, bottom, total, first, bottom - (lastTotal ? 2 : 1));
      const ops = putCells(index, now, [...cells, ...grand]);
      if (filter && now.filter && filter.bottom === range.bottom && intersection(filter, range)) {
        ops.push(...setProps(book, ['sheets', index, 'filter'], { range: rangeName({ ...filter, bottom }) }));
      }
      return { ops, selection };
    },
    (book) => {
      if (filtered) return nothing(selection);
      // What a group has goes one level deeper, twice the first time, for the groups are in that of the grand total.
      const now = book.sheets[index]!, news = new Set(groups.map(({ to }, i) => to + i + 1)), totals = new Set<number>();
      for (let row = first, before = 0; row <= range.bottom; row++) {
        if (isTotal(row)) totals.add(row + before);
        if (groups[before]?.to === row) before++;
      }
      const isFirst = outlineGroups(now, 'rows', first, bottom).length === 0;
      const levels = linesFrom(first, bottom - 1, (row) => {
        if (isFirst) return news.has(row) ? 1 : 2;
        if (news.has(row)) return levelOf(now, row - 1);
        return levelOf(now, row) + (totals.has(row) ? 0 : 1);
      });
      const ops = changeLines(index, now.grid, 'rows', levels.keys(), (_, of) => ({ level: Math.min(DEEPEST, levels.get(of)!) }));
      return { ops, selection };
    },
    (book) => {
      if (!pages) return nothing(selection);
      const breaks = new Set([...(book.sheets[index]!.page?.rowBreaks ?? []), ...groups.slice(0, -1).map(({ to }, i) => to + i + 2)]);
      return { ops: setProps(book, ['sheets', index, 'page'], { rowBreaks: [...breaks].sort((a, b) => a - b) }), selection };
    });
  return { ops: [...start.ops, ...ops], selection: select(index, { ...range, bottom }) };
}

const levelOf = ({ grid }: Sheet, row: number): number => grid.row(row)?.level ?? 0;
const bolder = (sheet: Sheet, row: number, column: number) =>
  internFormat(changedFormat(formatOf(sheet, row, column), { font: { bold: true } }) ?? {});

// The stretches of lines with the same value.
function linesFrom<T>(first: number, last: number, valueOf: (line: number) => T): Map<Lines, T> {
  const result = new Map<Lines, T>();
  for (let start = first, line = first; line <= last; line++) {
    if (line < last && valueOf(line + 1) === valueOf(start)) continue;
    result.set([start, line], valueOf(start));
    start = line + 1;
  }
  return result;
}

// A subtotal anywhere in the selected part of the row counts.
function totalRow({ grid }: Sheet, range: CellRange): (row: number) => boolean {
  const found = new Set<number>();
  grid.eachFormula((row, column, { formula }) => {
    if (isIn(range, row, column) && isSubtotal(formula)) found.add(row);
  });
  return (row) => found.has(row);
}

export function removeSubtotals(workbook: Workbook, selection: SheetSelection): SheetCommand {
  const { index, sheet, ranges: [range] } = selected(workbook, selection), isTotal = totalRow(sheet, range!), gone: CellRange[] = [];
  for (let row = range!.top; row <= Math.min(range!.bottom, sheet.grid.used?.bottom ?? -1); row++) {
    if (isTotal(row)) gone.push({ top: row, bottom: row, left: 0, right: MAX_COLUMNS - 1 });
  }
  const deleted = deletePieces(workbook, index, 'rows', linesIn('rows', gone));
  if (!deleted) return nothing(selection);
  const bottom = Math.max(range!.top, range!.bottom - gone.length), left = select(index, { ...range!, bottom });
  // In filter mode Excel removes the total rows but keeps the outline and visibility of the others.
  if (gone.length === range!.bottom - range!.top + 1 || (sheet.filter && hasCriteria(sheet.filter))) return { ops: deleted, selection: left };
  // A single cell tells Clear Outline to remove every group on the sheet. Limit it to the surviving rows.
  const rows = select(index, { top: range!.top, bottom, left: 0, right: MAX_COLUMNS - 1 });
  const { ops } = chain(workbook, left,
    () => ({ ops: deleted, selection: left }), (book) => clearOutline(book, rows, ['rows']));
  return { ops, selection: left };
}
