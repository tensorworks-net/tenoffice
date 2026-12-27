// What happens to references when rows, columns, cells or sheets come, go, move or get another name. References are
// written as text all over a workbook; REFERENCES says where, and `shiftReferences` gives the operations that keep them
// pointing at what they pointed at, as Excel does: ranges grow and shrink with what is in them, and what is gone is #REF!.
import type { Op, Path } from '../core/document/op.ts';
import type { Drawing } from '../core/drawing/model.ts';
import { withControlFormulas } from './control-formulas.ts';
import { entryOf } from '../core/entries.ts';
import { equal } from '../core/equal.ts';
import { followingEdit, MAX_COLUMNS, MAX_ROWS, type CellRange, type GridEdit, type How } from './grid.ts';
import { tokenize } from './formula/tokens.ts';
import type {
  AutoFilter, Cell, CellComment, CellPoint, ConditionalFormat, ConditionalRule, DefinedName, FilterColumn, PageSetup, PivotCache,
  Sheet, SheetAnchor, SheetDrawing, SheetTable, SheetView, Slicer, SortState, SparklineGroup, Threshold, Validation, Workbook,
} from './model.ts';
import { areaName, cellName, parseArea, parseRange, rangeName, sameName, scanPrefix, without } from './refs.ts';
import { landing, moverOf, Shift, shiftRange } from './shift-places.ts';

type Pieces = readonly (readonly [first: number, last: number])[];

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
  // Several pieces of whole rows or columns at once, in order, by where they are before anything is done: what goes, or
  // before the first of which so many come.
  | { readonly delete: 'rows' | 'columns'; readonly lines: Pieces }
  | { readonly insert: 'rows' | 'columns'; readonly lines: Pieces }
  // Cells cut and pasted, over what is there. `sheet` is the id of another sheet.
  | { readonly move: CellRange; readonly to: { readonly row: number; readonly column: number; readonly sheet?: string } }
  | { readonly rename: string }
  | { readonly remove: true };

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
  if (range === undefined || !old || !shift.range(cellName(old.top, old.left)) && !rowStays(old.top, old, shift)) return undefined;
  const { columns, sort, ...rest } = filter;
  const left = parseRange(range)!.left;
  const kept = Object.entries(columns ?? {}).flatMap(([offset, column]): [string, FilterColumn][] => {
    if (range === filter.range) return [[offset, column]]; // also if some of its cells are pushed out of it
    const place = shift.range(cellName(old.top, old.left + Number(offset)));
    return place === undefined ? [] : [[String(parseRange(place)!.left - left), column]];
  });
  const sorted = sort && shiftSort(sort, shift);
  return { ...rest, range, ...(columns && { columns: Object.fromEntries(kept) }), ...(sorted && { sort: sorted }) };
};

// Moving rows inside a filtered list leaves the filter and its sort covering all the data, even when the
// last row moves up. A table's filter follows the range of its table instead.
const shiftSheetFilter: Shifter<AutoFilter> = (filter, shift) => {
  const { edit } = shift;
  if (shift.isHere && 'move' in edit && edit.to.sheet === undefined) {
    const { move, to } = edit, area = parseRange(filter.range);
    if (area && move.left <= area.left && move.right >= area.right && to.column === move.left &&
      move.top > area.top && move.bottom <= area.bottom && to.row > area.top && to.row + move.bottom - move.top <= area.bottom) return filter;
  }
  return shiftFilter(filter, shift);
};

// The row of headings, which a table or filter cannot do without, or that of totals.
const rowStays = (row: number, { left, right }: CellRange, shift: Shift): boolean =>
  shift.range(rangeName({ top: row, bottom: row, left, right })) !== undefined;

// Where a column of a table is in the sheet once the edit is made.
function columnAfter({ top, left, bottom }: CellRange, column: number, shift: Shift): number | undefined {
  const at = left + column, place =
    shift.range(cellName(bottom, at)) ?? shift.range(cellName(top, at)) ?? shift.range(rangeName({ top, bottom, left: at, right: at }));
  return place === undefined ? undefined : parseRange(place)!.left;
}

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
      const place = columnAfter(old, i, shift);
      if (place === undefined) continue;
      add(place);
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
  const { filter, sort, totals, ...rest } = table;
  const headed = table.header === false || rowStays(old.top, old, shift);
  const filtered = headed && filter ? shiftFilter(filter, shift) : undefined, sorted = sort && shiftSort(sort, shift);
  return {
    ...rest,
    range, columns,
    ...(!headed && { header: false }),
    ...(totals && rowStays(old.bottom, old, shift) && { totals }),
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

// A slicer goes with its table, or the column of it.
function shiftSlicer(slicer: Slicer, { source }: Shift): Slicer | undefined {
  const { items } = slicer, { sheet, shift } = source, { edit } = shift;
  const table = items.from === 'table' && !('rename' in edit) ? sheet.tables?.find(({ id }) => id === items.table) : undefined, old = table && parseRange(table.range);
  if (!table || !old || items.from !== 'table') return slicer;
  const range = 'remove' in edit ? undefined : shift.range(table.range), column = 'move' in edit ? items.column : columnAfter(old, items.column, shift);
  if (range === undefined || column === undefined) return undefined;
  const now = 'move' in edit ? column : column - parseRange(range)!.left;
  return now === items.column ? slicer : { ...slicer, items: { ...items, column: now } };
}

const shiftDrawing: Shifter<SheetDrawing> = (item, shift) => {
  const anchor = item.move === 'absolute' ? item.anchor : shiftAnchor(item.anchor, shift, item.move !== 'oneCell');
  const slicer = item.slicer && shiftSlicer(item.slicer, shift);
  if (!anchor || (item.slicer && !slicer)) return undefined;
  const drawing = shiftContent(item.drawing, shift);
  const control = item.control && withControlFormulas(item.control, (text) => shift.formula(text));
  if (anchor === item.anchor && drawing === item.drawing && control === item.control && slicer === item.slicer) return item;
  return { ...item, anchor, drawing, ...(control !== undefined && { control }), ...(slicer && { slicer }) };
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

// A link is one of each of its cells, so it goes along with those that move, and there may be several then.
type Link = NonNullable<Sheet['links']>[number];
const shiftLink = (item: Link, shift: Shift): readonly Link[] | undefined => {
  const { anchor } = item.link, link = anchor === undefined ? item.link : { ...item.link, anchor: shift.formula(anchor) };
  return shift.ranges(item.range)?.split(' ').map((range) => ({ ...item, range, link }));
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
  const frozen = view[key] ?? 0, now = 'delete' in edit ? landing(edit, frozen) : landing(edit, frozen - 1) + 1;
  if (now === frozen) return view;
  const pane = view.paneTopLeft === undefined ? undefined : shiftPoint({ cell: view.paneTopLeft, dx: 0, dy: 0 }, shift).cell;
  return { ...view, [key]: now, ...(pane !== undefined && { paneTopLeft: pane }) };
};

const shiftMerge: Shifter<string> = (merge, shift) => {
  const range = shift.range(merge);
  return range?.includes(':') ? range : undefined;
};

// Something in a list can become several.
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
  'sheets/*/filter': shiftSheetFilter,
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
  const isOfLines = moverOf(edit) !== undefined;
  workbook.sheets.forEach((home, index) => {
    if (index === removed) return;
    const find = () => shiftCellFormulas(home, new Shift(workbook, sheet, home, edit), workbook);
    if (isOfLines) {
      // Of the sheet itself that is always said, for then it is known that what has to follow is all there. With a hundred thousand
      // formulas it takes a while to write each anew, and hardly anybody asks for all of them.
      if (home !== sheet && !home.grid.leadsElsewhere) return;
      const shift = new Shift(workbook, sheet, home, edit);
      const how: How = { formula: (text) => shift.formula(text), cell: (cell) => shiftedCell(cell, shift) };
      ops.push({ path: ['sheets', index, 'grid'], edit: followingEdit(how, () => find().get(undefined) ?? []) });
    } else for (const [target, cells] of find()) {
      if (cells.length) ops.push({ path: ['sheets', at(target ?? index), 'grid'], edit: { cells } satisfies GridEdit });
    }
  });
  return ops;
}

function visit(value: unknown, steps: readonly string[], path: Path, shifter: AnyShifter, shift: Shift, ops: Op[]): void {
  if (value === undefined) return;
  const [step, ...rest] = steps;
  if (step === undefined) {
    const all = shifter(value as never, shift), [result, ...more] = Array.isArray(all) ? all as readonly unknown[] : [all], at = path.at(-1);
    if (more.length) ops.push({ path: path.slice(0, -1), at: at as number + 1, remove: 0, insert: more });
    if (result !== undefined) difference(value, result, path, ops);
    else if (typeof at === 'number') ops.push({ path: path.slice(0, -1), at, remove: 1, insert: [] });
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
    let changed = shiftedCell(cell, shift, place);
    if (target !== undefined && changed.formula !== undefined) changed = { ...changed, formula: forOtherSheet(changed.formula, home.name, workbook.sheets[target]!.name) };
    if (changed === cell && target === undefined) return;
    let list = result.get(target);
    if (!list) result.set(target, (list = []));
    list.push([place.top, place.left, changed]);
  });
  return result;
}

// The same cell if nothing about it changes. `place` is where it goes, if it does not only follow its row or column.
function shiftedCell(cell: Cell, shift: Shift, place?: Pick<CellRange, 'top' | 'left'>): Cell {
  const formula = cell.formula === undefined ? undefined : shift.formula(cell.formula);
  if (!cell.array && !cell.table) return formula === cell.formula ? cell : { ...cell, formula: formula! };
  const changed: Cell = {
    ...cell,
    ...(formula !== undefined && { formula }),
    ...(cell.array && { array: place && cell.dynamic && 'move' in shift.edit ? spilledFrom(place, cell.array) : shiftOwn(cell.array, shift) }),
    ...(cell.table && { table: {
      range: shiftOwn(cell.table.range, shift),
      ...(cell.table.rowInput && { rowInput: shift.formula(cell.table.rowInput) }),
      ...(cell.table.columnInput && { columnInput: shift.formula(cell.table.columnInput) }),
    } }),
  };
  return equal(changed, cell) ? cell : changed;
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

