// For tests: all commands, on anything, and what must be so after each of them.
import { applyAll, type Op } from '../../core/document/op.ts';
import { shape, move as moveDrawings } from '../../core/drawing/edit/index.ts';
import { entryOf } from '../../core/entries.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { isEmpty } from '../../core/text/text.ts';
import { Calculation } from '../formula/calculation.ts';
import { tryParse } from '../formula/parse.ts';
import { Grid, MAX_COLUMNS, MAX_ROWS, type CellRange } from '../grid.ts';
import type { Cell, Sheet, Workbook } from '../model.ts';
import { cellName, parseCell, parseRange, parseRanges, rangeName } from '../refs.ts';
import { cellsOf } from '../layout/environment.ts';
import { itemsOfTable } from '../layout/slicers/buttons.ts';
import { slicersIn } from '../pivots/slicers.ts';
import { pasteHtml } from './clipboard/index.ts';
import * as edit from './index.ts';
import { isIn, PLAIN, spillsOf, type EditContext, type Place, type SheetSelection } from './selection.ts';
import { pick, type Dice } from './testing.ts';
import { textsIn } from './texts.ts';

const fonts = fixedFonts();
type Command = (book: Workbook, on: SheetSelection, dice: Dice, context: EditContext) => {
  readonly ops: readonly Op[]; readonly selection?: unknown,
};

function anyRange(dice: Dice, from: Place = { row: 0, column: 0 }): CellRange {
  const top = Math.min(MAX_ROWS - 9, from.row + dice(9)), left = Math.min(MAX_COLUMNS - 9, from.column + dice(8));
  switch (dice(16)) {
    case 0: return { top, bottom: top + dice(2), left: 0, right: MAX_COLUMNS - 1 };
    case 1: return { left, right: left + dice(2), top: 0, bottom: MAX_ROWS - 1 };
    case 2: case 3: case 4: case 5: return { top, left, bottom: top, right: left };
    case 6: return { left, right: left + dice(2), top: dice(2), bottom: MAX_ROWS - 2 }; // whole ones, less a step with Shift
    case 7: return { top, bottom: top + dice(2), left: dice(2), right: MAX_COLUMNS - 2 };
    default: return { top, left, bottom: top + dice(4), right: left + dice(3) };
  }
}
// Near the first cell, or anywhere in a large sheet.
function anySelection(book: Workbook, dice: Dice): SheetSelection {
  // Sheets that are only a chart have no cells.
  const withCells = [...book.sheets.keys()].filter((i) => book.sheets[i]!.type !== 'chartsheet');
  const index = pick(dice, withCells.length ? withCells : [0]);
  const { bottom = 0, right = 0 } = book.sheets[index]!.grid.used ?? {};
  const from = (bottom > 20 || right > 20) && dice(4) ? { row: dice(bottom), column: dice(right) } : undefined;
  const ranges = Array.from({ length: dice(5) ? 1 : 2 }, () => anyRange(dice, from)), { top, left } = ranges[0]!;
  return edit.select(index, ranges, { row: top, column: left });
}
const axis = (dice: Dice) => pick(dice, ['rows', 'columns'] as const);
const TEXTS = ['12', 'abc', '=A1+B2', '=SUM(A1:C3)', '1/2/2026', '50%', '=S!A1', '', "'x", '=Pens[Price]'];

const NONE = { ops: [] } as const;
// A cell in each table and pivot table.
const listsIn = ({ sheets }: Workbook): SheetSelection[] => sheets.flatMap(({ tables = [], pivots = [] }, i) =>
  [...tables, ...pivots].flatMap(({ range }) => { const place = parseRange(range); return place ? [edit.select(i, { ...place, bottom: place.top, right: place.left })] : []; }));
const sheetOf = (book: Workbook, on: SheetSelection): Sheet => book.sheets[on.path[1] as number]!;
const named = (book: Workbook, name: string, command: (name: string) => ReturnType<Command>): ReturnType<Command> => (edit.nameProblem(book, name) ? NONE : command(name));
const oneOf = <T>(list: readonly T[] = [], dice: Dice, command: (at: number, one: T) => ReturnType<Command>): ReturnType<Command> => {
  const at = dice(list.length || 1);
  return list.length ? command(at, list[at]!) : NONE;
};

// A box to tick, as it comes in files.
const insertBox = (sheet: number, at: number): readonly Op[] => [{ path: ['sheets', sheet, 'drawings'], at, remove: 0, insert: [{
  anchor: { x: 150, y: 10, width: 60, height: 20 }, control: '<x14:formControlPr objectType="CheckBox" fmlaLink="$B$2"/>',
  drawing: { type: 'shape', id: `box${sheet}`, name: 'Box', geometry: { preset: 'rect' } },
}] }];

const COMMANDS: Readonly<Record<string, Command>> = {
  enterText: (book, on, dice, context) => edit.enterText(
    book, on, pick(dice, TEXTS), { ...context, ...(!dice(3) && { all: true }), ...(!dice(9) && { array: true }) },
  ),
  enterValue: (book, on, dice) => edit.enterValue(book, on, pick(dice, [5, true, 'east']), 'yyyy-mm-dd'),
  clear: (book, on, dice) => edit.clear(book, on, pick(dice, ['contents', 'formats', 'comments', 'links', 'validations', 'all'])),
  formatCells: (book, on, dice) => edit.formatCells(
    book, on,
    pick(dice, [
      { font: { bold: true } }, { number: '0.00' }, { font: { bold: null } },
      { fill: { type: 'pattern', pattern: 'solid', color: { rgb: 'FF0000' } } },
    ]),
  ),
  toggleText: (book, on) => edit.toggleText(book, on, 'italic'),
  resizeText: (book, on, dice) => edit.resizeText(book, on, dice(2) ? 1 : -1),
  applyStyle: (book, on, dice) => edit.applyStyle(book, on, pick(dice, ['Normal', 'Good', 'Heading 1'])),
  changeDecimals: (book, on, dice) => edit.changeDecimals(book, on, dice(2) ? 1 : -1),
  setBorders: (book, on, dice) => edit.setBorders(
    book, on, dice(2) ? edit.outline({ style: 'thin' }) : edit.allBorders(dice(2) ? { style: 'thin' } : null),
  ),
  mergeCells: (book, on, dice) => edit.mergeCells(book, on, pick(dice, ['all', 'across', 'center'])),
  unmergeCells: (book, on) => edit.unmergeCells(book, on),
  setLink: (book, on) => edit.setLink(book, on, { url: 'https://example.org' }),
  noLink: (book, on) => edit.setLink(book, on, null),
  paste: (book, on, dice, context) => {
    const clip = edit.copy(book, anySelection(book, dice), context);
    const what = pick(dice, ['all', 'all', 'allWithWidths', 'values', 'formats', 'formulas', 'comments', 'validations'] as const);
    const how = { transpose: !dice(4), skipBlanks: !dice(4), link: !dice(8), ...(!dice(6) && { operation: '+' as const }) };
    return clip ? edit.paste(book, on, clip, { what, ...how }) : { ops: [] };
  },
  pasteText: (book, on, dice) => edit.pasteText(book, on, pick(dice, ['1\t2\n3\t4', 'x', '=A1\n"a\nb"'])),
  pasteHtml: (book, on) => pasteHtml(book, on, '<table><tr><td colspan=2>a<td>1</table>'),
  moveCells: (book, on, dice) => edit.moveCells(book, on, anySelection(book, dice)),
  moveLines: (book, on, dice) => edit.moveLines(book, on, axis(dice), dice(10)),
  fill: (book, on, dice) => edit.fill(book, on, pick(dice, ['down', 'right', 'up', 'left'])),
  fillTo: (book, on, dice) => {
    const [range] = parseRanges(on.ranges), by = dice(4);
    if (!dice(4)) return edit.fillTo(book, on, { ...range!, bottom: range!.top });
    const down = { ...range!, bottom: Math.min(MAX_ROWS - 1, range!.bottom + by) };
    return edit.fillTo(book, on, dice(2) ? down : { ...range!, right: Math.min(MAX_COLUMNS - 1, range!.right + by) });
  },
  fillSeries: (book, on, dice) => edit.fillSeries(book, on, { type: pick(dice, ['linear', 'growth', 'months']) }),
  insertLines: (book, on, dice) => edit.insertLines(book, on, axis(dice)),
  deleteLines: (book, on, dice) => edit.deleteLines(book, on, axis(dice)),
  insertCells: (book, on, dice) => edit.insertCells(book, on, pick(dice, ['down', 'right'])),
  deleteCells: (book, on, dice) => edit.deleteCells(book, on, pick(dice, ['up', 'left'])),
  setSize: (book, on, dice) => edit.setSize(book, on, axis(dice), 5 + dice(50)),
  autofit: (book, on, dice, context) => edit.autofit(book, on, axis(dice), { ...context, fonts }),
  hideLines: (book, on, dice) => edit.hideLines(book, on, axis(dice)),
  showLines: (book, on, dice) => edit.showLines(book, on, axis(dice)),
  groupLines: (book, on, dice) => edit.groupLines(book, on, axis(dice), dice(3) ? 1 : -1),
  clearOutline: (book, on) => edit.clearOutline(book, on),
  foldHere: (book, on, dice) => edit.foldHere(book, on, axis(dice), !dice(2)),
  showLevels: (book, on, dice) => edit.showLevels(book, on, axis(dice), dice(3)),
  addSubtotals: (book, on, dice, context) => edit.addSubtotals(book, on, { ...context, by: dice(3), columns: [dice(4)] }),
  removeSubtotals: (book, on) => edit.removeSubtotals(book, on),
  sortByColumn: (book, on, dice, context) => edit.sortByColumn(book, on, !dice(2), context),
  sortCells: (book, on, dice, context) => edit.sortCells(
    book, on, [{ at: dice(4) }, { at: dice(4), descending: true }], { ...context, header: !dice(2), byColumn: !dice(4) },
  ),
  toggleFilter: (book, on, _, context) => edit.toggleFilter(book, on, context),
  filterColumn: (book, on, dice, context) => edit.filterColumn(
    book, on, dice(3), pick(dice, [undefined, { type: 'values', values: ['east', '3'] }, { type: 'top', count: 1 }]), context,
  ),
  reapplyFilter: (book, on, _, context) => edit.reapplyFilter(book, on, context),
  clearFilter: (book, on, _, context) => edit.clearFilter(book, on, context),
  filterByCell: (book, on, _, context) => edit.filterByCell(book, on, 'value', context),
  textToColumns: (book, on, dice) => edit.textToColumns(book, on, { delimiters: [pick(dice, ['a', '-', 'e'])] }),
  removeDuplicates: (book, on, _, context) => edit.removeDuplicates(book, on, context),
  replaceAll: (book, on, _, context) => edit.replaceAll(book, on, { text: 'a' }, { text: 'bb' }, context),
  createTable: (book, on, dice, context) => edit.createTable(book, on, dice(2) ? {} : { header: !dice(2) }, context),
  resizeTable: (book, on, dice) => edit.resizeTable(book, on, anyRange(dice, parseCell(on.active))),
  toggleTotals: (book, on, _, context) => edit.toggleTotals(book, on, context),
  setTotal: (book, on, dice) => edit.setTotal(book, on, dice(2) ? { function: 'average' } : { label: 'All' }),
  toggleHeader: (book, on) => edit.toggleHeader(book, on),
  renameTable: (book, on, dice) => named(book, `Table_${dice(5)}`, (name) => edit.renameTable(book, on, name)),
  convertToRange: (book, on) => edit.convertToRange(book, on),
  addName: (book, on, dice) => named(book, `name_${dice(4)}`, (name) => edit.addName(book, on, { name })),
  changeName: (book, on, dice) => {
    const name = `other_${dice(4)}`;
    return oneOf(book.names, dice, (item, old) =>
      edit.nameProblem(book, name, old.sheet === undefined ? {} : { scope: old.sheet }) ? NONE : edit.changeName(book, on, item, { name }));
  },
  removeName: (book, on, dice) => oneOf(book.names, dice, (item) => edit.removeName(book, on, item)),
  namesFromEdges: (book, on, _, context) => edit.namesFromEdges(book, on, { top: true, left: true }, context),
  addCondition: (book, on, dice) => edit.addCondition(
    book, on, { rule: dice(2) ? { type: 'duplicates' } : { type: 'formula', formulas: [`=${on.active}>$C$3`] } },
  ),
  changeCondition: (book, on, dice) => oneOf(sheetOf(book, on).conditions, dice, (item) => edit.changeCondition(book, on, item, { ranges: rangeName(anyRange(dice)) })),
  clearConditions: (book, on, dice) => edit.clearConditions(book, on, !dice(5)),
  setValidation: (book, on, dice) => edit.setValidation(book, on, dice(3) ? { type: 'custom', formulas: [`=${on.active}<>""`] } : null),
  addComment: (book, on, dice) => edit.addComment(
    book, on, { text: 'hm', author: pick(dice, ['Ann', 'Bob']), date: new Date(0) }, !dice(2),
  ),
  resolveComment: (book, on, dice) => oneOf(sheetOf(book, on).comments, dice, (_, { id }) => edit.resolveComment(book, on, id, !dice(3))),
  replyToComment: (book, on, dice) => oneOf(sheetOf(book, on).comments, dice, (_, { id }) => edit.replyToComment(book, on, id, { text: 'so', author: 'Ann', date: new Date(0) })),
  removeComment: (book, on, dice) => oneOf(sheetOf(book, on).comments, dice, (_, { id }) => edit.removeComment(book, on, id)),
  addSheet: (book, on) => edit.addSheet(book, on),
  renameSheet: (book, on, dice) => {
    const name = pick(dice, ['Data', "It's", 'S', 'x y']);
    return edit.sheetNameProblem(book, name) ? NONE : edit.renameSheet(book, on, name);
  },
  moveSheet: (book, on, dice) => edit.moveSheet(book, on, dice(5)),
  duplicateSheet: (book, on) => (book.sheets.length < 6 ? edit.duplicateSheet(book, on) : { ops: [] }),
  hideSheet: (book, on, dice) => edit.showSheets(book, on, [on.path[1] as number], !dice(2)),
  deleteSheets: (book, on) => edit.deleteSheets(book, on),
  freezePanes: (book, on) => edit.freezePanes(book, on),
  setPrintArea: (book, on, dice) => edit.setPrintArea(book, on, pick(dice, ['set', 'add', null])),
  setPrintTitles: (book, on, dice) => edit.setPrintTitles(book, on, { rows: [0, dice(3)] }),
  togglePageBreak: (book, on) => edit.togglePageBreak(book, on),
  insertChart: (book, on, _, context) => ({ ops: edit.insertChart(book, on, 'column', { ...context, fonts }).ops }),
  insertShape: (book, on, dice) => ({
    ops: edit.insertDrawings(book, on.path[1] as number, [shape('rect', { x: dice(200), y: dice(200), width: 50, height: 20 })], fonts).ops,
  }),
  moveShapes: (book, on) => {
    const index = on.path[1] as number;
    const drawings = (book.sheets[index]!.drawings ?? []).map((_, i) => ({ path: ['sheets', index, 'drawings', i, 'drawing'] }));
    return { ops: edit.editDrawings(book, index, { drawings }, fonts, (page, own) => moveDrawings(page, own, [15, 7])).ops };
  },
  setControl: (book, on, dice) => {
    const index = on.path[1] as number, drawings = book.sheets[index]!.drawings ?? [], at = drawings.findIndex(({ control }) => control !== undefined);
    return at < 0 ? { ops: insertBox(index, drawings.length) } : { ops: edit.setControl(book, on, ['sheets', index, 'drawings', at], { value: !dice(2) }).ops };
  },
  createPivot: (book, on, dice, context) => oneOf(book.sheets.flatMap(({ tables = [] }) => tables), dice, (_, { name, columns }) =>
    edit.createPivot(book, on, { source: name, rows: [columns[0]!.name], values: [columns.at(-1)!.name] }, context)),
  refreshAllPivots: (book, on, _, context) => edit.refreshAllPivots(book, on, context),
  insertSlicers: (book, _, dice, context) => oneOf(listsIn(book), dice, (_, at) => {
    const names = edit.slicerFields(book, at, context)?.map(({ name }) => name) ?? [];
    return { ops: oneOf(names, dice, (_, name) => edit.insertSlicers(book, at, [name], { ...context, fonts })).ops };
  }),
  setSlicer: (book, on, dice, context) => oneOf(slicersIn(book), dice, (_, { sheet, item, slicer: { items } }) => {
    const texts = items.from === 'table' ? itemsOfTable(items, { workbook: book, sheet, cells: cellsOf(book, {}) }) : items.from === 'pivot' ? items.list : [];
    const press = dice(5) ? { does: 'choose', text: pick(dice, [...texts.map(({ text }) => text), '(blank)']), ...(dice(2) && { how: pick(dice, ['also', 'upTo'] as const) }) } as const : { does: 'clear' } as const;
    return edit.setSlicer(book, on, ['sheets', sheet, 'drawings', item], press, context);
  }),
  changeSlicer: (book, on, dice, context) => oneOf(slicersIn(book), dice, (_, { sheet, item }) =>
    edit.changeSlicer(book, on, ['sheets', sheet, 'drawings', item], pick(dice, [{ descending: true }, { descending: null, columns: 2 }, { noData: 'hidden', caption: null }]), context)),
  addSparklines: (book, on, dice) => edit.addSparklines(book, on, anyRange(dice, parseCell(on.active))),
};

// ---- what must always be so ----

export function* problems(book: Workbook): Generator<string> {
  yield* edit.validate(book);
  // As with a sheet, a rename doesn't make an unreadable formula a new problem.
  for (const { name, formula } of book.names) if (!tryParse(formula)) yield `${name}: defined name is ${formula}`;
  for (const [i, sheet] of book.sheets.entries()) {
    const { name, grid, merges = [] } = sheet;
    for (const { path, text, kind } of textsIn(sheet, ['sheets', i])) {
      const isRead = kind === 'title' || kind === 'control' ? true
        : kind === 'range' || kind === 'ranges' ? parseRanges(text).length > 0 && text.split(' ').every((part) => parseRange(part))
        : kind === 'point' || kind === 'corner' || kind === 'place' ? parseCell(text)
        : tryParse(text);
      if (!isRead) yield `${name}: ${path.slice(2).join('/')} is ${text}`;
    }
    for (const area of merges.map((text) => parseRange(text)!)) {
      for (const [row, column, { value, formula }] of grid.cells(area)) {
        if ((row !== area.top || column !== area.left) && (value !== undefined || formula !== undefined)) {
          yield `${name}: ${cellName(row, column)} is under merged cells`;
        }
      }
    }
    for (const [row, column, { formula }] of grid.cells()) {
      if (formula !== undefined && !tryParse(formula)) yield `${name}: ${cellName(row, column)} is =${formula}`;
    }
  }
}

function* badSelection({ sheets }: Workbook, { path, ranges, active }: SheetSelection): Generator<string> {
  const all = parseRanges(ranges), place = parseCell(active);
  if (!sheets[path[1] as number]) yield `the sheet ${path[1]} is selected`;
  if (!place || !all.some((range) => isIn(range, place.row, place.column))) yield `${active} is active in ${ranges}`;
}

// As plain data whose properties are in one order.
function sorted(value: unknown): unknown {
  if (value instanceof Grid) return sorted(withoutEdge(value));
  const data: unknown = value !== null && typeof value === 'object' && 'toJSON' in value
    ? (value as { toJSON(): unknown }).toJSON()
    : value;
  if (Array.isArray(data) || (data && typeof data === 'object' && Symbol.iterator in data)) return Array.from(data as unknown[], sorted);
  if (typeof data !== 'object' || data === null) return data;
  const said = Object.entries(data).filter(([, item]) => item !== undefined).sort(([a], [b]) => (a < b ? -1 : 1));
  return Object.fromEntries(said.map(([key, item]) => [key, sorted(item)]));
}
// What is pushed over the end of a sheet comes back in a shared workbook, but a plain one has forgotten it.
const EDGE = 200;
function withoutEdge(grid: Grid): unknown {
  const cut = <T>(runs: Iterable<readonly [number, number, T]>, end: number) =>
    [...runs].filter(([at]) => at < end).map(([at, count, value]) => [at, Math.min(count, end - at), value]);
  return {
    rows: cut(grid.rows(), MAX_ROWS - EDGE), columns: cut(grid.columns(), MAX_COLUMNS - EDGE),
    cells: Array.from(
      grid.cells({ top: 0, left: 0, bottom: MAX_ROWS - EDGE, right: MAX_COLUMNS - EDGE }),
      ([row, column, cell]) => [row, column, plainly(cell)],
    ),
  };
}
// Files have formats that say nothing, a shared workbook has not.
function plainly({ format, ...content }: Cell): Cell {
  return { ...content, ...(format && isEmpty(format) ? isEmpty(content) && { format: PLAIN } : { format }) };
}
function difference(a: unknown, b: unknown, path = ''): string {
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return `${path} ${JSON.stringify(a)} and ${JSON.stringify(b)}`;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const [x, y] = [a, b].map((item) => entryOf(item as Record<string, unknown>, key));
    if (JSON.stringify(x) !== JSON.stringify(y)) return difference(x, y, `${path}/${key}`);
  }
  return path;
}

export const hasMore = ({ sheets }: Workbook, cells: number): boolean => sheets.some(({ grid }) => {
  let count = 0;
  for (const _ of grid.cells()) if (++count > cells) return true;
  return false;
});
// Whole rows that were filled make everything after them slow.
export const isLarge = (book: Workbook): boolean => hasMore(book, 2000);

export interface Tried {
  readonly label: string;
  readonly result: ReturnType<Command>;
  readonly time: number;                   // ms of computing, which other programs on the same machine do not lengthen
}

export const COMMAND_NAMES: readonly string[] = Object.keys(COMMANDS);
export function anyCommand(book: Workbook, dice: Dice, among = COMMAND_NAMES): Tried {
  const name = pick(dice, among), on = anySelection(book, dice), calculation = dice(3) ? new Calculation(book) : undefined;
  calculation?.calculate();
  const label = `${name} on ${book.sheets[on.path[1] as number]!.name}!${on.ranges}`, start = process.cpuUsage();
  try {
    const result = entryOf(COMMANDS, name)!(book, on, dice, { fonts, now: new Date(0), ...(calculation && { calculation }) });
    const { user, system } = process.cpuUsage(start);
    return { label, result, time: (user + system) / 1000 };
  } catch (error) {
    throw new Error(`${label}: ${String(error)}`, { cause: error });
  }
}

// Nothing if all is well with what a command did.
// What formulas have spilled, by the document, which nobody typed: `sheet!cell` with what is there.
function* spilled(book: Workbook): Generator<readonly [string, Cell]> {
  for (const sheet of book.sheets) {
    for (const { row: top, column: left, area } of spillsOf(sheet)) {
      for (const [row, column, cell] of sheet.grid.cells(area)) {
        if (row !== top || column !== left) yield [`${sheet.name}!${cellName(row, column)}`, cell];
      }
    }
  }
}

export function* mistakes(book: Workbook, { ops, selection }: ReturnType<Command>): Generator<string> {
  const next = applyAll(book, ops);
  const isSame = (a: Workbook, b: Workbook): boolean => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
  yield* problems(next);
  const results = new Set(Array.from(spilled(book), ([, { value }]) => value));
  for (const [at, { value, formula }] of spilled(next)) {
    if (formula !== undefined || (value !== undefined && !results.has(value))) yield `${at} is taken for a result: ${formula ?? value}`;
  }
  if (selection) yield* badSelection(next, selection as SheetSelection);
  if (hasMore(next, 100_000)) return;      // a filled column takes more memory to compare than there is
  const shared = new edit.SharedWorkbook(book, 1), { changes } = shared.commit(ops);
  if (!isSame(shared.document, next)) yield `a shared workbook differs: ${difference(sorted(next), sorted(shared.document))}`;
  if (changes.length) shared.toggle([[1, 1, changes.length]], true);
  if (!isSame(shared.document, book)) yield `not undone: ${difference(sorted(book), sorted(shared.document))}`;
}
