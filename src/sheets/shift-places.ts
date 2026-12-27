// Where places are after something was done to a sheet: rows and columns, ranges, and the references in formulas.
import { equal } from '../core/equal.ts';
import { renumbered, withReferences, type Reference } from './formula/references.ts';
import { MAX_COLUMNS, MAX_ROWS, type CellRange } from './grid.ts';
import type { Sheet, Workbook } from './model.ts';
import {
  areaName, bounds, contains, intersection, parseRange, parseRanges, prefixName, rangeName, rangeOf, sameName, without,
  type Area, type Place, type SheetPrefix,
} from './refs.ts';
import type { SheetEdit } from './shift.ts';

// ---- places ----

type LinesEdit = Extract<SheetEdit, { insert: unknown } | { delete: unknown }>;

// Where a row or column is after some came or went; of one that is gone, where the next one that stays is.
export function landing(edit: LinesEdit, index: number): number {
  const isInsert = 'insert' in edit;
  if (!('lines' in edit)) return index < edit.at ? index : isInsert ? index + edit.count : Math.max(edit.at, index - edit.count);
  const { lines } = edit, before = sizeBefore(lines);
  let low = 0, high = lines.length;        // the first piece that begins after it
  while (low < high) {
    const middle = (low + high) >> 1;
    if (lines[middle]![0] <= index) low = middle + 1;
    else high = middle;
  }
  if (!low) return index;
  const [first, last] = lines[low - 1]!;
  if (isInsert) return index + before[low - 1]! + last + 1 - first;
  return (index > last ? index - (last + 1 - first) : first) - before[low - 1]!;
}

// The same, but -1 for one that is gone. Undefined if the edit is none of whole rows or columns.
export function moverOf(edit: SheetEdit): ((index: number) => number) | undefined {
  if (!('insert' in edit || 'delete' in edit) || ('within' in edit && edit.within)) return undefined;
  if ('lines' in edit) return 'insert' in edit ? (index) => landing(edit, index) : (index) => (landing(edit, index + 1) > landing(edit, index) ? landing(edit, index) : -1);
  const { at, count } = edit, end = at + count;
  return 'insert' in edit ? (index) => (index < at ? index : index + count) : (index) => (index < at ? index : index < end ? -1 : index - count);
}
const stays = (index: number): number => index;

// How many rows or columns the pieces before each have.
const counts = new WeakMap<object, readonly number[]>();
function sizeBefore(lines: readonly (readonly [first: number, last: number])[]): readonly number[] {
  let found = counts.get(lines);
  if (!found) {
    let sum = 0;
    counts.set(lines, (found = lines.map(([first, last]) => (sum += last - first + 1) - (last - first + 1))));
  }
  return found;
}

// Where the rows or columns from `first` to `last` are afterwards, or undefined if they are all gone.
function shiftSpan(first: number, last: number, edit: SheetEdit, limit: number, isRange: boolean): readonly [number, number] | undefined {
  if (first === 0 && last === limit - 1) return [first, last];
  if ('insert' in edit) {
    const from = landing(edit, first);
    return from < limit ? [from, Math.min(landing(edit, last), limit - 1)] : undefined;
  }
  if (!('delete' in edit)) return [first, last];
  const from = landing(edit, first), to = landing(edit, last + 1) - 1;
  // In a formula Excel keeps the far end of B2:B1048576 at the bottom as long as any of the range survives.
  // Even B1048576:B1048576 grows when rows above go, while B1048576 alone follows the cell.
  return from <= to ? [from, isRange && last === limit - 1 ? last : to] : undefined;
}

// Where a range of the edited sheet is afterwards, or undefined if it is gone. If it moved to another sheet, `sheet` says so.
export function shiftRange(range: CellRange, edit: SheetEdit, isRangeReference = false): (CellRange & { readonly sheet?: string }) | undefined {
  if ('move' in edit) return moveRange(range, edit.move, edit.to, isRangeReference);
  if (!('insert' in edit || 'delete' in edit)) return range;
  const rows = ('insert' in edit ? edit.insert : edit.delete) === 'rows';
  const [low, high] = rows ? [range.left, range.right] : [range.top, range.bottom];
  if ('within' in edit && edit.within && (low < edit.within[0] || high > edit.within[1])) return range;
  const span = rows ? shiftSpan(range.top, range.bottom, edit, MAX_ROWS, isRangeReference)
    : shiftSpan(range.left, range.right, edit, MAX_COLUMNS, isRangeReference);
  if (!span) return undefined;
  const [first, last] = rows ? [range.top, range.bottom] : [range.left, range.right];
  if (span[0] === first && span[1] === last) return range;
  return rows ? { ...range, top: span[0], bottom: span[1] } : { ...range, left: span[0], right: span[1] };
}

type Target = Extract<SheetEdit, { move: unknown }>['to'];

const moved = (range: CellRange, rows: number, columns: number): CellRange =>
  ({ top: range.top + rows, left: range.left + columns, bottom: range.bottom + rows, right: range.right + columns });

// Pasting across just one edge truncates that side of the reference.
function pastedSpan(first: number, last: number, low: number, high: number): readonly [number, number] | undefined {
  if (low <= first && last <= high) return undefined;
  if (low < first && first <= high) return [high + 1, last];
  if (high > last && last >= low) return [first, low - 1];
  return [first, last];
}

// A cut spanning the full width or height of a range can take an edge with it.
function moveSpan(first: number, last: number, start: number, end: number, delta: number, isRange: boolean): readonly [number, number] | undefined {
  const movesFirst = start <= first && first <= end, movesLast = start <= last && last <= end;
  const low = start + delta, high = end + delta;
  if (isRange) {
    if (!movesFirst && !movesLast) return pastedSpan(first, last, low, high);
    // In a formula, an edge cut back into the range leaves the intervening cells in the reference.
    // If the paste covers the opposite edge, that edge now follows the outside of the paste.
    const hitsFirst = low <= first && first <= high, hitsLast = low <= last && last <= high;
    if (movesFirst && (hitsLast || (first === start && high < last))) return [Math.min(first + delta, end + 1), hitsLast ? high : last];
    if (movesLast && (hitsFirst || (last === end && first < low))) return [hitsFirst ? low : first, Math.max(last + delta, start - 1)];
  }
  if (low <= first && last <= high) return undefined;
  const a = movesFirst ? first + delta : first, b = movesLast ? last + delta : last;
  return a >= 0 && a <= b ? [a, b] : [first, last];
}

function moveRange(range: CellRange, from: CellRange, to: Target, isRange: boolean): (CellRange & { readonly sheet?: string }) | undefined {
  const rows = to.row - from.top, columns = to.column - from.left;
  if (contains(from, range)) return { ...moved(range, rows, columns), ...(to.sheet !== undefined && { sheet: to.sheet }) };
  if (to.sheet !== undefined) return range;
  if (columns === 0 && from.left <= range.left && from.right >= range.right) {
    if (isRange && range.top === 0 && range.bottom === MAX_ROWS - 1) return range;
    const span = moveSpan(range.top, range.bottom, from.top, from.bottom, rows, isRange);
    return span && { ...range, top: span[0], bottom: span[1] };
  }
  if (rows === 0 && from.top <= range.top && from.bottom >= range.bottom) {
    if (isRange && range.left === 0 && range.right === MAX_COLUMNS - 1) return range;
    const span = moveSpan(range.left, range.right, from.left, from.right, columns, isRange);
    return span && { ...range, left: span[0], right: span[1] };
  }
  const target = moved(from, rows, columns);
  if (!isRange) return contains(target, range) ? undefined : range;
  return pastedArea(range, from, target, rows, columns);
}

// A cut out of the original row or column can still affect a formula if the paste covers an entire edge.
function pastedArea(range: CellRange, from: CellRange, target: CellRange, rows: number, columns: number): CellRange | undefined {
  const over = intersection(target, range);
  if (!over) return range;
  const width = over.left === range.left && over.right === range.right, height = over.top === range.top && over.bottom === range.bottom;
  if (!width && !height) return range;
  // Work down the rows when the paste spans the width, across the columns otherwise.
  const first = width ? 'top' : 'left', last = width ? 'bottom' : 'right';
  const start = width ? 'left' : 'top', end = width ? 'right' : 'bottom';
  const cut = intersection(from, range);
  const cutFirst = cut?.[first] === range[first], cutLast = cut?.[last] === range[last];
  const cutStart = cut?.[start] === range[start], cutEnd = cut?.[end] === range[end];
  const span = pastedSpan(range[first], range[last], target[first], target[last]);
  if (!span) {
    const edge = (cutFirst && cutLast && (cutStart || cutEnd)) || (cutStart && cutEnd && (cutFirst || cutLast));
    return cut && edge ? moved(cut, rows, columns) : undefined;
  }
  const hitsFirst = over[first] === range[first], hitsLast = over[last] === range[last];
  if ((!hitsFirst && !hitsLast) || (hitsFirst && cutFirst) || (hitsLast && cutLast)) return range;
  // Corners cut from the opposite edge follow the move across the range. If the corner
  // is an endpoint of the reference, its other coordinate moves too and the paste sets the far edge.
  const opposite = hitsFirst ? cutLast : cutFirst, along = width ? rows : columns, across = width ? columns : rows;
  const a = range[start] + (opposite && cutStart ? across : 0), b = range[end] + (opposite && cutEnd ? across : 0);
  const low = Math.min(a, b), high = Math.max(a, b);
  let [near, far] = span;
  if (hitsFirst && opposite && cutEnd) [near, far] = [target[first], range[last] + along];
  if (hitsLast && opposite && cutStart) [near, far] = [range[first] + along, target[last]];
  return width ? { top: near, bottom: far, left: low, right: high } : { top: low, bottom: high, left: near, right: far };
}

// As shiftRange, for something that every cell of a range has for itself (a condition, a validation): the range may
// come apart, when only some of its cells move.
function shiftCells(range: CellRange, edit: SheetEdit): CellRange[] {
  if ('move' in edit) {
    const { move, to } = edit, rows = to.row - move.top, columns = to.column - move.left, shared = intersection(range, move);
    const stay = without(range, move).flatMap((part) =>
      to.sheet === undefined ? without(part, moved(move, rows, columns)) : [part],
    );
    return shared && to.sheet === undefined ? [...stay, moved(shared, rows, columns)] : stay;
  }
  if (!('insert' in edit || 'delete' in edit)) return [range];
  if ('within' in edit && edit.within) {
    const [first, last] = edit.within;
    const band =
      ('insert' in edit ? edit.insert : edit.delete) === 'rows'
        ? { top: 0, left: first, bottom: MAX_ROWS - 1, right: last }
        : { top: first, left: 0, bottom: last, right: MAX_COLUMNS - 1 };
    const shared = intersection(range, band), inside = shared && shiftRange(shared, edit);
    return [...without(range, band), ...(inside ? [inside] : [])];
  }
  const all = shiftRange(range, edit);
  return all ? [all] : [];
}

// ---- formulas ----

// What a shift does to the places that belong to one sheet, or to the workbook (without `home`).
export class Shift {
  readonly edit: SheetEdit;
  readonly #workbook: Workbook;
  readonly #sheet: Sheet;                  // the one that is edited
  readonly #home: Sheet | undefined;
  readonly #rowAt: ((row: number) => number) | undefined; // if whole rows or columns of this sheet come or go
  readonly #columnAt: ((column: number) => number) | undefined;

  constructor(workbook: Workbook, sheet: Sheet, home: Sheet | undefined, edit: SheetEdit) {
    this.#workbook = workbook;
    this.#sheet = sheet;
    this.#home = home;
    this.edit = edit;
    const mover = home === sheet ? moverOf(edit) : undefined, isRows = 'insert' in edit ? edit.insert === 'rows' : 'delete' in edit && edit.delete === 'rows';
    this.#rowAt = mover && (isRows ? mover : stays);
    this.#columnAt = mover && (isRows ? stays : mover);
  }

  // What happens in the sheet that is edited, for what lies elsewhere and belongs to something there.
  get source(): { readonly sheet: Sheet; readonly shift: Shift } {
    return { sheet: this.#sheet, shift: new Shift(this.#workbook, this.#sheet, this.#sheet, this.edit) };
  }

  // The edit moves cells of the sheet that these places are in.
  get isHere(): boolean {
    return this.#home === this.#sheet && !('rename' in this.edit || 'remove' in this.edit);
  }

  range(text: string): string | undefined {
    const range = this.isHere ? parseRange(text) : undefined;
    if (!range) return text;
    const result = shiftRange(range, this.edit);
    return result === range ? text : result && result.sheet === undefined ? rangeName(result) : undefined;
  }

  ranges(text: string): string | undefined {
    if (!this.isHere) return text;
    const old = parseRanges(text), result = old.flatMap((range) => shiftCells(range, this.edit));
    if (!result.length) return undefined;
    return equal(result, old) ? text : result.map(rangeName).join(' ');
  }

  // How far the first cell of some ranges goes, which is what relative places in the formulas of conditions count from.
  anchor(before: string, after: string): readonly [rows: number, columns: number] {
    const a = bounds(parseRanges(before)), b = bounds(parseRanges(after));
    return a && b ? [b.top - a.top, b.left - a.left] : [0, 0];
  }

  // `anchor` is for formulas whose relative places count from a cell that moves so far, and not from their own.
  formula(text: string, anchor?: readonly [rows: number, columns: number]): string {
    const { edit } = this;
    const quick = this.#rowAt && !anchor ? renumbered(text, this.#rowAt, this.#columnAt!) : undefined;
    if (quick !== undefined) return quick;
    if (this.#home !== this.#sheet && !anchor && !mentions(text, this.#sheet.name)) return text;
    if ('rename' in edit || 'remove' in edit)
      return withReferences(text, (reference) => this.#prefixed(reference, text.slice(reference.behind, reference.end)));
    return withReferences(text, ({ area: place, prefix }) => {
      const area = place && prefix ? { ...place, sheet: prefix } : place, result = area && this.#area(area, anchor);
      return result === area ? undefined : result ? areaName(result) : `${prefix ? prefixName(prefix) : ''}#REF!`;
    });
  }

  #area(area: Area, anchor?: readonly [rows: number, columns: number]): Area | undefined {
    const { sheet: prefix } = area;
    if (prefix?.book !== undefined || prefix?.last !== undefined) return area; // Excel leaves 3D references as they are
    const isTarget = prefix?.sheet === undefined ? this.#home === this.#sheet : sameName(prefix.sheet, this.#sheet.name);
    if (anchor) return anchoredArea(area, anchor, isTarget ? this.edit : undefined);
    // A formula that moves to another sheet names the one it came from.
    if (!isTarget) return area;
    const range = rangeOf(area), result = shiftRange(range, this.edit, !!area.to);
    if (result === range || !result) return result && area;
    const to = result.sheet === undefined ? undefined : this.#workbook.sheets.find(({ id }) => id === result.sheet)?.name;
    return withRange(to === undefined ? area : { ...area, sheet: { sheet: to } }, result);
  }

  // For a sheet that is renamed or removed.
  #prefixed({ prefix }: Reference, rest: string): string | undefined {
    if (!prefix || prefix.book !== undefined || prefix.sheet === undefined) return undefined;
    const { sheet, last } = prefix, { name } = this.#sheet, { edit } = this;
    if (!sameName(sheet, name) && !(last !== undefined && sameName(last, name))) return undefined;
    if ('rename' in edit) {
      const renamed = (old: string): string => (sameName(old, name) ? edit.rename : old);
      return prefixName({ sheet: renamed(sheet), ...(last !== undefined && { last: renamed(last) }) }) + rest;
    }
    const left = last === undefined ? undefined : this.#withoutEnd(sheet, last);
    return left ? prefixName(left) + rest : rest === '#REF!' ? rest : `#REF!${rest}`;
  }

  // A 3D reference that loses its first or last sheet ends at the next one inside.
  #withoutEnd(first: string, last: string): SheetPrefix | undefined {
    const { sheets } = this.#workbook, index = (name: string): number => sheets.findIndex((sheet) => sameName(sheet.name, name));
    const [low, high] = [index(first), index(last)].sort((a, b) => a - b) as [number, number];
    const names = low < 0 ? [] : sheets.slice(low, high + 1).filter((sheet) => sheet !== this.#sheet).map(({ name }) => name);
    if (!names.length) return undefined;
    return names.length === 1 ? { sheet: names[0]! } : { sheet: names[0]!, last: names.at(-1)! };
  }
}

const mentions = (formula: string, sheet: string): boolean => {
  if (!formula.includes('!')) return false;
  return formula.toLowerCase().includes(sheet.replaceAll("'", "''").toLowerCase());
};

// The area with other rows and columns, its corners in the order they were written.
function withRange(area: Area, { top, left, bottom, right }: CellRange): Area {
  const { from, to } = area;
  if (!to) return { ...area, from: { ...from, row: top, column: left } };
  const down = from.row <= to.row, along = from.column <= to.column;
  return {
    ...area,
    from: { ...from, row: down ? top : bottom, column: along ? left : right },
    to: { ...to, row: down ? bottom : top, column: along ? right : left },
  };
}

// What is relative goes along with the anchor, what is fixed is shifted (if it is in the sheet that is edited).
function anchoredArea(area: Area, [rows, columns]: readonly [number, number], edit: SheetEdit | undefined): Area | undefined {
  const { from, to = from, whole } = area;
  const fixed = [from, to].every(
    ({ fixedRow, fixedColumn }) => (fixedRow || whole === 'columns') && (fixedColumn || whole === 'rows'),
  );
  if (fixed) {
    const range = rangeOf(area), result = edit ? shiftRange(range, edit, !!area.to) : range;
    return result === range ? area : result && withRange(area, result);
  }
  let gone = false;
  const shift = (place: Place): Place => {
    // What is fixed goes with its row or column, and to the one that takes its place if that is deleted.
    const cell = { top: place.row, bottom: place.row, left: place.column, right: place.column };
    const one = edit && !('move' in edit) ? shiftRange(cell, edit) : cell;
    const lost = !(edit && 'delete' in edit) ? cell
      : edit.delete === 'rows' ? { ...cell, top: landing(edit, place.row) } : { ...cell, left: landing(edit, place.column) };
    const { top, left } = one ?? lost;
    const row = whole === 'columns' ? place.row : !place.fixedRow ? place.row + rows : top;
    const column = whole === 'rows' ? place.column : !place.fixedColumn ? place.column + columns : left;
    if (row < 0 || row >= MAX_ROWS || column < 0 || column >= MAX_COLUMNS) gone = true;
    return row === place.row && column === place.column ? place : { ...place, row, column };
  };
  const first = shift(from), second = area.to && shift(area.to);
  if (gone) return undefined;
  return first === from && second === area.to ? area : { ...area, from: first, ...(second && { to: second }) };
}
