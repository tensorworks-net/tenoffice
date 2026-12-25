// Lines around and between cells.
import { chain } from '../../core/document/op.ts';
import { MAX_COLUMNS, MAX_ROWS, type CellRange } from '../grid.ts';
import type { CellBorder, Workbook } from '../model.ts';
import { changedFormat, restyle, type FormatChange } from './formats.ts';
import { selected, type SheetCommand, type SheetSelection } from './selection.ts';

// The lines of a range, the inner ones among them. Null takes one away; what is not said stays.
export interface BorderChange {
  readonly top?: CellBorder | null;
  readonly bottom?: CellBorder | null;
  readonly left?: CellBorder | null;
  readonly right?: CellBorder | null;
  readonly insideHorizontal?: CellBorder | null;
  readonly insideVertical?: CellBorder | null;
  readonly diagonalUp?: CellBorder | null;
  readonly diagonalDown?: CellBorder | null;
}

export const outline = (border: CellBorder | null): BorderChange => ({ top: border, bottom: border, left: border, right: border });
export const allBorders = (border: CellBorder | null): BorderChange =>
  ({ ...outline(border), insideHorizontal: border, insideVertical: border });

export function setBorders(workbook: Workbook, selection: SheetSelection, change: BorderChange): SheetCommand {
  const { index, ranges } = selected(workbook, selection);
  const zones = ranges.flatMap((range) => zonesOf(range, change));
  // One after the other: whole columns leave cells behind that belong to the next zone.
  return chain(workbook, selection, ...zones.map(({ range, borders }) => (book: Workbook) =>
    ({ ops: restyle(index, book.sheets[index]!, [range], (format) => changedFormat(format, { borders })), selection })));
}

interface Zone {
  readonly range: CellRange;
  readonly borders: NonNullable<FormatChange['borders']>;
}

// The cells at the edges have other lines than those inside, and what is beside the range gives its line up to it.
function zonesOf({ top, left, bottom, right }: CellRange, change: BorderChange): Zone[] {
  const rows = bands(top, bottom, MAX_ROWS - 1), columns = bands(left, right, MAX_COLUMNS - 1), zones: Zone[] = [];
  const { diagonalUp, diagonalDown } = change, diagonal = diagonalUp ?? diagonalDown;
  for (const row of rows) {
    for (const column of columns) {
      const lines = {
        top: row.isFirst ? change.top : change.insideHorizontal, bottom: row.isLast ? change.bottom : change.insideHorizontal,
        left: column.isFirst ? change.left : change.insideVertical, right: column.isLast ? change.right : change.insideVertical,
        diagonalUp: diagonalUp === undefined ? undefined : diagonalUp !== null || null,
        diagonalDown: diagonalDown === undefined ? undefined : diagonalDown !== null || null,
        diagonal: diagonal ?? undefined,
      };
      const borders = Object.fromEntries(Object.entries(lines).filter(([, line]) => line !== undefined));
      if (Object.keys(borders).length) {
        zones.push({ range: { top: row.from, bottom: row.to, left: column.from, right: column.to }, borders });
      }
    }
  }
  const beside = (range: CellRange, borders: Zone['borders'], line: CellBorder | null | undefined): void => {
    if (line !== undefined) zones.push({ range, borders });
  };
  if (top > 0) beside({ top: top - 1, bottom: top - 1, left, right }, { bottom: null }, change.top);
  if (bottom < MAX_ROWS - 1) beside({ top: bottom + 1, bottom: bottom + 1, left, right }, { top: null }, change.bottom);
  if (left > 0) beside({ top, bottom, left: left - 1, right: left - 1 }, { right: null }, change.left);
  if (right < MAX_COLUMNS - 1) beside({ top, bottom, left: right + 1, right: right + 1 }, { left: null }, change.right);
  return zones;
}

// The first row or column, those between, and the last. Of whole columns all rows are alike.
function bands(
  first: number, last: number, end: number,
): { readonly from: number; readonly to: number; readonly isFirst: boolean; readonly isLast: boolean }[] {
  const goesOn = last === end;
  if (first === 0 && goesOn) return [{ from: first, to: last, isFirst: false, isLast: false }];
  if (first === last) return [{ from: first, to: last, isFirst: true, isLast: true }];
  const inner = { from: first + 1, to: goesOn ? last : last - 1, isFirst: false, isLast: false };
  return [
    { from: first, to: first, isFirst: true, isLast: false }, ...(inner.from <= inner.to ? [inner] : []),
    ...(goesOn ? [] : [{ from: last, to: last, isFirst: false, isLast: true }]),
  ];
}
