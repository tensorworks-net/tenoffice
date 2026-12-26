// Adding up what is there: Alt+=.
import { chain } from '../../core/document/op.ts';
import { localName, toLocal } from '../formula/locales/index.ts';
import type { CellRange } from '../grid.ts';
import type { Workbook } from '../model.ts';
import { rangeName } from '../refs.ts';
import { enterText } from './enter.ts';
import {
  cellRange, heightOf, isOneCell, nothing, select, selected, usedPart, valuesOf, widthOf, type EditContext, type SheetCommand, type SheetSelection,
} from './selection.ts';

export interface SumOptions extends EditContext {
  readonly function?: string;              // default SUM; AVERAGE, COUNT, MAX and MIN are the others in Excel's menu
}

// What a sum in the active cell would be of: the numbers above it, or else those before it in the row. There may be blank cells
// between, which count, so that what is written there later does too.
export function sumFor(workbook: Workbook, selection: SheetSelection, context: EditContext = {}): CellRange | undefined {
  const { index, active: { row, column } } = selected(workbook, selection), values = valuesOf(workbook, context);
  const above = runOf(row, (line) => values.value(index, line, column)), before = runOf(column, (line) => values.value(index, row, line));
  if (above && (!before || above.gap <= before.gap)) return { top: above.first, bottom: row - 1, left: column, right: column };
  return before && { top: row, bottom: row, left: before.first, right: column - 1 };
}

const FAR = 10_000;                        // blank cells that are looked over

// The numbers that end closest before a line, and how far from it.
function runOf(end: number, valueAt: (line: number) => unknown): { readonly first: number; readonly gap: number } | undefined {
  let last = end - 1;
  while (last >= 0 && end - last < FAR && (valueAt(last) ?? null) === null) last--;
  let first = last;
  while (first >= 0 && typeof valueAt(first) === 'number') first--;
  return first < last ? { first: first + 1, gap: end - 1 - last } : undefined;
}

// Sums of the selected columns below them, of a row beside it, and of both if a blank row and a blank column are selected along.
export function addSums(workbook: Workbook, selection: SheetSelection, options: SumOptions = {}): SheetCommand {
  const { function: name = 'SUM', ...context } = options, { index, sheet, ranges: [range, ...others] } = selected(workbook, selection);
  const isBlank = (part: CellRange): boolean => {
    for (const [, , { value, formula }] of sheet.grid.cells(part)) if (value !== undefined || formula !== undefined) return false;
    return true;
  };
  const used = range && usedPart(sheet, range);
  if (!range || !used || others.length || isOneCell(range)) return nothing(selection);
  const { top, left } = range, bottom = Math.min(range.bottom, used.bottom + 1), right = Math.min(range.right, used.right + 1);
  const isRow = heightOf(range) === 1, hasRoomBelow = !isRow && isBlank({ ...range, top: bottom });
  const hasRoomBeside = widthOf(range) > 1 && isBlank({ ...range, left: right });
  const isBeside = isRow || hasRoomBeside, isBelow = !isRow && (hasRoomBelow || !hasRoomBeside);
  const last = { row: hasRoomBelow ? bottom - 1 : bottom, column: hasRoomBeside ? right - 1 : right }; // of the numbers
  const sums: [row: number, column: number, of: CellRange][] = [];
  if (isBelow) for (let column = left; column <= last.column; column++) {
    sums.push([last.row + 1, column, { top, bottom: last.row, left: column, right: column }]);
  }
  if (isBeside) for (let row = top; row <= last.row + (isBelow ? 1 : 0); row++) {
    sums.push([row, last.column + 1, { top: row, bottom: row, left, right: last.column }]);
  }
  if (!sums.every(([row, column]) => isBlank(cellRange({ row, column })))) return nothing(selection);
  return chain(workbook, selection, ...sums.map(([row, column, of]) => (book: Workbook): SheetCommand => {
    const text = `=${localName(name, context.locale)}(${toLocal(rangeName(of), context.locale)})`;
    return { ops: enterText(book, select(index, cellRange({ row, column })), text, { ...context, tables: false }).ops, selection };
  }));
}
