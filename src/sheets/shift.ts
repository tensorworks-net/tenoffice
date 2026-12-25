// What happens to references when rows, columns, cells or sheets come, go, move or get another name. References are
// written as text all over a workbook; REFERENCES says where, and `shiftReferences` gives the operations that keep them
// pointing at what they pointed at, as Excel does: ranges grow and shrink with what is in them, and what is gone is #REF!.
import type { Op, Path } from '../core/document/op.ts';
import type { Drawing } from '../core/drawing/model.ts';
import { entryOf } from '../core/entries.ts';
import { equal } from '../core/equal.ts';
import { MAX_COLUMNS, MAX_ROWS, type CellRange, type GridEdit } from './grid.ts';
import { withReferences, type Reference } from './formula/references.ts';
import { tokenize } from './formula/tokens.ts';
import type {
  AutoFilter, Cell, CellComment, CellPoint, ConditionalFormat, ConditionalRule, DefinedName, FilterColumn, PageSetup, PivotCache,
  Sheet, SheetAnchor, SheetDrawing, SheetTable, SheetView, SortState, SparklineGroup, Threshold, Validation, Workbook,
} from './model.ts';
import {
  areaName, bounds, cellName, contains, intersection, parseArea, parseRange, parseRanges, prefixName, rangeName, rangeOf,
  sameName, scanPrefix, without, type Area, type Place, type SheetPrefix,
} from './refs.ts';

// Something done to a sheet that moves what is in it.
export type SheetEdit =
  // Whole rows or columns, or only the cells `within` some columns (for rows) or rows: those behind are pushed aside or move up.
  | {
      readonly insert: 'rows' | 'columns';
      readonly at: number;
      readonly count: number;
      readonly within?: readonly [first: number, last: number];
    }
  | {
      readonly delete: 'rows' | 'columns';
      readonly at: number;
      readonly count: number;
      readonly within?: readonly [first: number, last: number];
    }
  // Several pieces of whole rows or columns at once, in order, by where they are before any goes.
  | { readonly delete: 'rows' | 'columns'; readonly lines: readonly (readonly [first: number, last: number])[] }
  // Cells cut and pasted, over what is there. `sheet` is the id of another sheet.
  | { readonly move: CellRange; readonly to: { readonly row: number; readonly column: number; readonly sheet?: string } }
  | { readonly rename: string }
  | { readonly remove: true };

// ---- places ----

type Deletion = Extract<SheetEdit, { delete: unknown }>;

// Where a row or column is after some were deleted; of one that is gone, where the next one that stays is.
function landing(edit: Deletion, index: number): number {
  if (!('lines' in edit)) return index < edit.at ? index : Math.max(edit.at, index - edit.count);
  const { lines } = edit, before = goneBefore(lines);
  let low = 0, high = lines.length;        // the first piece that begins after it
  while (low < high) {
    const middle = (low + high) >> 1;
    if (lines[middle]![0] <= index) low = middle + 1;
    else high = middle;
  }
  if (!low) return index;
  const [first, last] = lines[low - 1]!;
  return (index > last ? index - (last + 1 - first) : first) - before[low - 1]!;
}

// How many are gone before each piece.
const counts = new WeakMap<object, readonly number[]>();
function goneBefore(lines: readonly (readonly [first: number, last: number])[]): readonly number[] {
  let found = counts.get(lines);
  if (!found) {
    let sum = 0;
    counts.set(lines, (found = lines.map(([first, last]) => (sum += last - first + 1) - (last - first + 1))));
  }
  return found;
}

// Where the rows or columns from `first` to `last` are afterwards, or undefined if they are all gone.
function shiftSpan(first: number, last: number, edit: SheetEdit, limit: number): readonly [number, number] | undefined {
  if (first === 0 && last === limit - 1) return [first, last];
  if ('insert' in edit) {
    const { at, count } = edit;
    const from = first >= at ? first + count : first;
    return from < limit ? [from, Math.min(last >= at ? last + count : last, limit - 1)] : undefined;
  }
  if (!('delete' in edit)) return [first, last];
  const from = landing(edit, first), to = landing(edit, last + 1) - 1;
  return from <= to ? [from, to] : undefined;
}

// Where a range of the edited sheet is afterwards, or undefined if it is gone. If it moved to another sheet, `sheet` says so.
export function shiftRange(range: CellRange, edit: SheetEdit): (CellRange & { readonly sheet?: string }) | undefined {
  if ('move' in edit) return moveRange(range, edit.move, edit.to);
  if (!('insert' in edit || 'delete' in edit)) return range;
  const rows = ('insert' in edit ? edit.insert : edit.delete) === 'rows';
  const [low, high] = rows ? [range.left, range.right] : [range.top, range.bottom];
  if ('within' in edit && edit.within && (low < edit.within[0] || high > edit.within[1])) return range;
  const span = rows ? shiftSpan(range.top, range.bottom, edit, MAX_ROWS) : shiftSpan(range.left, range.right, edit, MAX_COLUMNS);
  if (!span) return undefined;
  const [first, last] = rows ? [range.top, range.bottom] : [range.left, range.right];
  if (span[0] === first && span[1] === last) return range;
  return rows ? { ...range, top: span[0], bottom: span[1] } : { ...range, left: span[0], right: span[1] };
}

type Target = Extract<SheetEdit, { move: unknown }>['to'];

const moved = (range: CellRange, rows: number, columns: number): CellRange =>
  ({ top: range.top + rows, left: range.left + columns, bottom: range.bottom + rows, right: range.right + columns });

function moveRange(range: CellRange, from: CellRange, to: Target): (CellRange & { readonly sheet?: string }) | undefined {
  const rows = to.row - from.top, columns = to.column - from.left;
  if (contains(from, range)) return { ...moved(range, rows, columns), ...(to.sheet !== undefined && { sheet: to.sheet }) };
  if (to.sheet !== undefined) return range;
  if (contains(moved(from, rows, columns), range)) return undefined; // pasted over
  // A whole edge of the range moved along or against its direction takes the range with it.
  if (columns === 0 && from.left <= range.left && from.right >= range.right) {
    const top = from.top <= range.top && from.bottom >= range.top ? range.top + rows : range.top;
    const bottom = from.top <= range.bottom && from.bottom >= range.bottom ? range.bottom + rows : range.bottom;
    if (top >= 0 && top <= bottom) return { ...range, top, bottom };
  }
  if (rows === 0 && from.top <= range.top && from.bottom >= range.bottom) {
    const left = from.left <= range.left && from.right >= range.left ? range.left + columns : range.left;
    const right = from.left <= range.right && from.right >= range.right ? range.right + columns : range.right;
    if (left >= 0 && left <= right) return { ...range, left, right };
  }
  return range;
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
class Shift {
  readonly edit: SheetEdit;
  readonly #workbook: Workbook;
  readonly #sheet: Sheet;                  // the one that is edited
  readonly #home: Sheet | undefined;

  constructor(workbook: Workbook, sheet: Sheet, home: Sheet | undefined, edit: SheetEdit) {
    this.#workbook = workbook;
    this.#sheet = sheet;
    this.#home = home;
    this.edit = edit;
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
    const range = rangeOf(area), result = shiftRange(range, this.edit);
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
    const range = rangeOf(area), result = edit ? shiftRange(range, edit) : range;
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

// ---- where references are ----

// Gives a value with its references shifted, the same one if none changed, or undefined if it is gone with its place.
type Shifter<T> = (value: T, shift: Shift) => T | undefined;

const own =
  <K extends string>(key: K, how: 'range' | 'ranges' = 'range') =>
  <T extends { readonly [P in K]: string }>(value: T, shift: Shift): T | undefined => {
    const place = shift[how](value[key]);
    return place === undefined ? undefined : place === value[key] ? value : { ...value, [key]: place };
  };

// Conditions and validations: formulas count from the first cell of the ranges.
const conditional =
  <T extends { readonly ranges: string }>(change: (value: T, formula: (text: string) => string) => T): Shifter<T> =>
  (value, shift) => {
    const ranges = shift.ranges(value.ranges);
    if (ranges === undefined) return undefined;
    const anchor = shift.anchor(value.ranges, ranges);
    const result = change(value, (text) => shift.formula(text, anchor));
    return ranges === value.ranges ? result : { ...result, ranges };
  };

const threshold = (at: Threshold, formula: (text: string) => string): Threshold =>
  at.value === undefined ? at : { ...at, value: formula(at.value) };

function shiftRule(rule: ConditionalRule, formula: (text: string) => string): ConditionalRule {
  switch (rule.type) {
    case 'scale': return { ...rule, stops: rule.stops.map((stop) => ({ ...stop, at: threshold(stop.at, formula) })) };
    case 'bar': return { ...rule, min: threshold(rule.min, formula), max: threshold(rule.max, formula) };
    case 'icons': return { ...rule, thresholds: rule.thresholds.map((at) => threshold(at, formula)) };
    default: return 'formulas' in rule && rule.formulas ? { ...rule, formulas: rule.formulas.map(formula) } : rule;
  }
}

const shiftSort: Shifter<SortState> = (sort, shift) => {
  const range = shift.range(sort.range);
  return range === undefined ? undefined : { ...sort, range, keys: sort.keys.flatMap((key) => own('range')(key, shift) ?? []) };
};

const shiftFilter: Shifter<AutoFilter> = (filter, shift) => {
  const range = shift.range(filter.range);
  const old = parseRange(filter.range);
  if (range === undefined || !old || !shift.range(cellName(old.top, old.left)) && !firstRowStays(old, shift)) return undefined;
  const { columns, sort, ...rest } = filter;
  const left = parseRange(range)!.left;
  const kept = Object.entries(columns ?? {}).flatMap(([offset, column]): [string, FilterColumn][] => {
    const place = shift.range(cellName(old.top, old.left + Number(offset)));
    return place === undefined ? [] : [[String(parseRange(place)!.left - left), column]];
  });
  const sorted = sort && shiftSort(sort, shift);
  return { ...rest, range, ...(columns && { columns: Object.fromEntries(kept) }), ...(sorted && { sort: sorted }) };
};

// The row of headings, which a table or filter cannot do without.
const firstRowStays = ({ top, left, right }: CellRange, shift: Shift): boolean =>
  shift.range(rangeName({ top, bottom: top, left, right })) !== undefined;

const shiftTable: Shifter<SheetTable> = (table, shift) => {
  const range = shift.range(table.range), old = parseRange(table.range);
  if (range === undefined || !old) return undefined;
  const columns: SheetTable['columns'][number][] = [];
  const names = new Set(table.columns.map(({ name }) => name.toLowerCase()));
  const { left, right } = parseRange(range)!;
  const add = (until: number): void => { // columns that were inserted
    for (let n = 1; left + columns.length < until; n++) {
      if (names.has(`column${n}`)) continue;
      names.add(`column${n}`);
      columns.push({ name: `Column${n}` });
    }
  };
  for (const [i, column] of table.columns.entries()) {
    if (!('move' in shift.edit)) {         // a cell that is moved away leaves the table as it is
      const cells = { ...old, left: old.left + i, right: old.left + i };
      const place =
        shift.range(cellName(old.bottom, cells.left)) ??
        shift.range(cellName(old.top, cells.left)) ??
        shift.range(rangeName(cells));
      if (place === undefined) continue;
      add(parseRange(place)!.left);
    }
    const change = (text: string | undefined): string | undefined => text && shift.formula(text);
    const formula = change(column.formula), totalsFormula = change(column.totalsFormula);
    columns.push(
      formula === column.formula && totalsFormula === column.totalsFormula
        ? column
        : { ...column, ...(formula && { formula }), ...(totalsFormula && { totalsFormula }) },
    );
  }
  add(right + 1);
  const { filter, sort, ...rest } = table;
  const headed = table.header === false || firstRowStays(old, shift);
  const filtered = headed && filter ? shiftFilter(filter, shift) : undefined, sorted = sort && shiftSort(sort, shift);
  return {
    ...rest,
    range, columns,
    ...(!headed && { header: false }),
    ...(filtered && { filter: filtered }),
    ...(sorted && { sort: sorted }),
  };
};

// The corner of a drawing. If its cell goes, it is where the cells behind come to be, or in the last ones of the sheet.
function shiftPoint(point: CellPoint, shift: Shift): CellPoint {
  const place = shift.range(point.cell);
  if (place === point.cell) return point;
  if (place !== undefined) return { ...point, cell: place };
  const { edit } = shift, range = parseRange(point.cell);
  if (range && 'insert' in edit) {
    return { ...point, cell: edit.insert === 'rows' ? cellName(MAX_ROWS - 1, range.left) : cellName(range.top, MAX_COLUMNS - 1) };
  }
  if (!range || !('delete' in edit)) return point;
  return edit.delete === 'rows'
    ? { cell: cellName(landing(edit, range.top), range.left), dx: point.dx, dy: 0 }
    : { cell: cellName(range.top, landing(edit, range.left)), dx: 0, dy: point.dy };
}

function shiftAnchor(anchor: SheetAnchor, shift: Shift, sized = true): SheetAnchor | undefined {
  if (!('from' in anchor) || !shift.isHere) return anchor;
  const from = shiftPoint(anchor.from, shift);
  if (!('to' in anchor)) return from === anchor.from ? anchor : { ...anchor, from };
  const a = parseRange(anchor.from.cell), b = parseRange(anchor.to.cell);
  if (!a || !b) return anchor;
  if (sized) {
    if (shift.range(rangeName({ ...a, bottom: Math.max(a.top, b.bottom), right: Math.max(a.left, b.right) })) === undefined)
      return undefined;
    const to = shiftPoint(anchor.to, shift);
    return from === anchor.from && to === anchor.to ? anchor : { from, to };
  }
  const now = parseRange(from.cell)!;
  const row = Math.min(b.top + now.top - a.top, MAX_ROWS - 1), column = Math.min(b.left + now.left - a.left, MAX_COLUMNS - 1);
  return from === anchor.from ? anchor : { from, to: { ...anchor.to, cell: cellName(row, column) } };
}

const shiftDrawing: Shifter<SheetDrawing> = (item, shift) => {
  const anchor = item.move === 'absolute' ? item.anchor : shiftAnchor(item.anchor, shift, item.move !== 'oneCell');
  if (!anchor) return undefined;
  const drawing = shiftContent(item.drawing, shift);
  return anchor === item.anchor && drawing === item.drawing ? item : { ...item, anchor, drawing };
};

// The data of charts, and the cells whose text shapes show.
function shiftContent(drawing: Drawing, shift: Shift): Drawing {
  if (drawing.type === 'group') {
    const children = drawing.children.map((inner) => shiftContent(inner, shift));
    return children.every((inner, i) => inner === drawing.children[i]) ? drawing : { ...drawing, children };
  }
  if (drawing.type === 'chart') {
    const chart = withFormulas(drawing.chart, shift);
    return chart === drawing.chart ? drawing : { ...drawing, chart };
  }
  if (drawing.type !== 'shape' || drawing.formula === undefined) return drawing;
  const formula = shift.formula(drawing.formula);
  return formula === drawing.formula ? drawing : { ...drawing, formula };
}

// Everything in a chart that comes from cells says so in a property `formula`.
function withFormulas<T>(value: T, shift: Shift): T {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) {
    const items = value.map((item: unknown) => withFormulas(item, shift));
    return items.every((item, i) => item === value[i]) ? value : (items as T);
  }
  let result = value;
  for (const key in value) {
    const old = value[key],
      changed = key === 'formula' && typeof old === 'string' ? shift.formula(old) : withFormulas(old, shift);
    if (changed !== old) result = { ...result, [key]: changed };
  }
  return result;
}

const shiftComment: Shifter<CellComment> = (comment, shift) => {
  const cell = shift.range(comment.cell), box = comment.box && shiftAnchor(comment.box, shift, false);
  return cell === undefined
    ? undefined
    : cell === comment.cell && box === comment.box
      ? comment
      : { ...comment, cell, ...(box && { box }) };
};

const shiftSparklines: Shifter<SparklineGroup> = (group, shift) => {
  const lines = group.lines.flatMap(({ source, cell }) => {
    const place = shift.range(cell);
    return place === undefined ? [] : [{ source: shift.formula(source), cell: place }];
  });
  return lines.length ? { ...group, lines, ...(group.dates !== undefined && { dates: shift.formula(group.dates) }) } : undefined;
};

const shiftLink: Shifter<NonNullable<Sheet['links']>[number]> = (item, shift) => {
  const range = shift.range(item.range), { anchor } = item.link;
  if (range === undefined) return undefined;
  return { ...item, range, ...(anchor !== undefined && { link: { ...item.link, anchor: shift.formula(anchor) } }) };
};

// Rows and columns by number: breaks between pages, and how many are frozen.
function shiftIndexes(
  list: readonly number[] | undefined,
  what: 'rows' | 'columns',
  shift: Shift,
): readonly number[] | undefined {
  return list?.flatMap((index) => {
    const place = shift.range(
      what === 'rows' ? `${index + 1}:${index + 1}` : rangeName({ top: 0, bottom: MAX_ROWS - 1, left: index, right: index }),
    );
    const range = place === undefined ? undefined : parseRange(place);
    return range ? [what === 'rows' ? range.top : range.left] : [];
  });
}

const shiftPage: Shifter<PageSetup> = (page, shift) => {
  const rowBreaks = shiftIndexes(page.rowBreaks, 'rows', shift), columnBreaks = shiftIndexes(page.columnBreaks, 'columns', shift);
  return { ...page, ...(rowBreaks && { rowBreaks }), ...(columnBreaks && { columnBreaks }) };
};

const shiftView: Shifter<SheetView> = (view, shift) => {
  const { edit } = shift;
  if (!shift.isHere || !('insert' in edit || 'delete' in edit) || ('within' in edit && edit.within)) return view;
  const key = ('insert' in edit ? edit.insert : edit.delete) === 'rows' ? 'frozenRows' : 'frozenColumns';
  const frozen = view[key] ?? 0, now = 'delete' in edit ? landing(edit, frozen) : edit.at < frozen ? frozen + edit.count : frozen;
  if (now === frozen) return view;
  const pane = view.paneTopLeft === undefined ? undefined : shiftPoint({ cell: view.paneTopLeft, dx: 0, dy: 0 }, shift).cell;
  return { ...view, [key]: now, ...(pane !== undefined && { paneTopLeft: pane }) };
};

const shiftMerge: Shifter<string> = (merge, shift) => {
  const range = shift.range(merge);
  return range?.includes(':') ? range : undefined;
};

type AnyShifter = (value: never, shift: Shift) => unknown;

// All places in a workbook where references are, but for the cells. `*` is every element of a list or record: one whose
// place is gone is taken out. `sheets/*` counts places from that sheet.
const REFERENCES: Readonly<Record<string, AnyShifter>> = {
  'names/*': ((name, shift) => ({ ...name, formula: shift.formula(name.formula, [0, 0]) })) satisfies Shifter<DefinedName>,
  'pivotCaches/*': ((cache, shift) =>
    cache.source === undefined ? cache : { ...cache, source: shift.formula(cache.source) }) satisfies Shifter<PivotCache>,
  'sheets/*/merges/*': shiftMerge,
  'sheets/*/conditions/*': conditional<ConditionalFormat>((value, formula) => ({
    ...value,
    rule: shiftRule(value.rule, formula),
  })),
  'sheets/*/validations/*': conditional<Validation>((value, formula) => ({ ...value, formulas: value.formulas.map(formula) })),
  'sheets/*/filter': shiftFilter,
  'sheets/*/sort': shiftSort,
  'sheets/*/tables/*': shiftTable,
  'sheets/*/links/*': shiftLink,
  'sheets/*/comments/*': shiftComment,
  'sheets/*/drawings/*': shiftDrawing,
  'sheets/*/sparklines/*': shiftSparklines,
  'sheets/*/pivots/*': own('range'),
  'sheets/*/protectedRanges/*': own('ranges', 'ranges'),
  'sheets/*/ignoredErrors/*': own('ranges', 'ranges'),
  'sheets/*/page': shiftPage,
  'sheets/*/view': shiftView,
};

// ---- operations ----

// What to do to the workbook, once the edit itself is made, for its references to follow. `workbook` is as it was before.
export function shiftReferences(workbook: Workbook, sheetId: string, edit: SheetEdit): Op[] {
  const sheet = workbook.sheets.find(({ id }) => id === sheetId);
  if (!sheet) throw new RangeError(`There is no sheet ${sheetId}`);
  const removed = 'remove' in edit ? workbook.sheets.indexOf(sheet) : Infinity;
  const ops: Op[] = [];
  const at = (index: number): number => (index > removed ? index - 1 : index); // where a sheet is after the edit

  for (const [pattern, shifter] of Object.entries(REFERENCES)) {
    const [first, ...rest] = pattern.split('/') as [keyof Workbook, ...string[]];
    if (first === 'sheets') {
      workbook.sheets.forEach((home, index) => {
        if (index !== removed)
          visit(home, rest.slice(1), ['sheets', at(index)], shifter, new Shift(workbook, sheet, home, edit), ops);
      });
    } else visit(workbook, [first, ...rest], [], shifter, new Shift(workbook, sheet, undefined, edit), ops);
  }
  workbook.sheets.forEach((home, index) => {
    if (index === removed) return;
    for (const [target, cells] of shiftCellFormulas(home, new Shift(workbook, sheet, home, edit), workbook)) {
      if (cells.length) ops.push({ path: ['sheets', at(target ?? index), 'grid'], edit: { cells } satisfies GridEdit });
    }
  });
  return ops;
}

function visit(value: unknown, steps: readonly string[], path: Path, shifter: AnyShifter, shift: Shift, ops: Op[]): void {
  if (value === undefined) return;
  const [step, ...rest] = steps;
  if (step === undefined) {
    const result = shifter(value as never, shift);
    if (result !== undefined) difference(value, result, path, ops);
    else if (typeof path.at(-1) === 'number')
      ops.push({ path: path.slice(0, -1), at: path.at(-1) as number, remove: 1, insert: [] });
    else ops.push({ path, set: undefined });
  } else if (step !== '*') visit(entryOf(value as Record<string, unknown>, step), rest, [...path, step], shifter, shift, ops);
  else if (Array.isArray(value))
    for (let i = value.length - 1; i >= 0; i--) visit(value[i], rest, [...path, i], shifter, shift, ops); // from the end, for some are taken out
  else
    for (const key in value as object)
      visit(entryOf(value as Record<string, unknown>, key), rest, [...path, key], shifter, shift, ops);
}

// The smallest properties that changed, for they are what merges with other people's changes.
function difference(before: unknown, after: unknown, path: Path, ops: Op[]): void {
  if (equal(before, after)) return;
  const isPlain = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
  if (isPlain(before) && isPlain(after)) {
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)]))
      difference(entryOf(before, key), entryOf(after, key), [...path, key], ops);
  } else if (Array.isArray(before) && Array.isArray(after) && before.length === after.length)
    before.forEach((value, i) => difference(value, after[i], [...path, i], ops));
  else ops.push({ path, set: after });
}

type CellEdits = (readonly [row: number, column: number, cell: Cell])[];

// Cells with formulas that change, where they are after the edit, by the sheet they are in (undefined: the same).
function shiftCellFormulas(home: Sheet, shift: Shift, workbook: Workbook): Map<number | undefined, CellEdits> {
  const result = new Map<number | undefined, CellEdits>();
  const { edit, isHere } = shift;
  home.grid.eachFormula((row, column, cell) => {
    const place = isHere ? shiftRange({ top: row, left: column, bottom: row, right: column }, edit) : { top: row, left: column };
    if (!place) return;
    const target =
      'sheet' in place && place.sheet !== undefined ? workbook.sheets.findIndex(({ id }) => id === place.sheet) : undefined;
    let formula = cell.formula === undefined ? undefined : shift.formula(cell.formula);
    if (formula !== undefined && target !== undefined) formula = forOtherSheet(formula, home.name, workbook.sheets[target]!.name);
    if (formula === cell.formula && target === undefined && !cell.array && !cell.table) return;
    const changed: Cell = {
      ...cell,
      ...(formula !== undefined && { formula }),
      ...(cell.array && { array: cell.dynamic && 'move' in edit ? spilledFrom(place, cell.array) : shiftOwn(cell.array, shift) }),
      ...(cell.table && { table: {
        range: shiftOwn(cell.table.range, shift),
        ...(cell.table.rowInput && { rowInput: shift.formula(cell.table.rowInput) }),
        ...(cell.table.columnInput && { columnInput: shift.formula(cell.table.columnInput) }),
      } }),
    };
    if (equal(changed, cell)) return;
    let list = result.get(target);
    if (!list) result.set(target, (list = []));
    list.push([place.top, place.left, changed]);
  });
  return result;
}

// What a formula fills goes where the formula goes, to another sheet too.
function shiftOwn(text: string, shift: Shift): string {
  const range = shift.isHere ? parseRange(text) : undefined, result = range && shiftRange(range, shift.edit);
  return result ? rangeName(result) : text;
}

// What spills is as large wherever its first cell goes, even if that goes alone.
function spilledFrom({ top, left }: Pick<CellRange, 'top' | 'left'>, text: string): string {
  const range = parseRange(text);
  return range
    ? rangeName({
        top, left,
        bottom: Math.min(range.bottom + top - range.top, MAX_ROWS - 1),
        right: Math.min(range.right + left - range.left, MAX_COLUMNS - 1),
      })
    : text;
}

// A formula cut from one sheet and pasted in another: what had no sheet in front was in the first.
function forOtherSheet(formula: string, from: string, to: string): string {
  return tokenize(formula).map(({ type, text }) => {
    const area = type === 'area' ? parseArea(text) : undefined;
    if (!area) return text;
    if (!area.sheet) return areaName({ ...area, sheet: { sheet: from } });
    return area.sheet.book === undefined && area.sheet.last === undefined && sameName(area.sheet.sheet ?? '', to)
      ? areaName({ from: area.from, ...(area.to && { to: area.to }), ...(area.whole && { whole: area.whole }) })
      : text;
  }).join('');
}

// ---- names ----

// A formula that calls a table or a defined name by its new name.
export function renameInFormula(formula: string, from: string, to: string): string {
  return tokenize(formula).map(({ type, text }) => {
    if (type !== 'name' && type !== 'table') return text;
    const start = scanPrefix(text, 0)?.end ?? 0, bracket = type === 'table' ? text.indexOf('[', start) : text.length;
    return sameName(text.slice(start, bracket), from) ? text.slice(0, start) + to + text.slice(bracket) : text;
  }).join('');
}

