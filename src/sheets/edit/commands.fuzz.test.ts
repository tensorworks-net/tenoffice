// All commands, on anything, in any order. Whatever one does must be possible, leave a workbook that Excel would open, do
// the same to a shared workbook as to a plain one, and be gone when it is undone. And two people who do such things at the
// same time end up with the same.
import { expect, test } from 'vitest';
import { applyAll, type Op } from '../../core/document/op.ts';
import { shape, move as moveDrawings } from '../../core/drawing/edit/index.ts';
import { OFFICE_THEME } from '../../core/drawing/office-theme.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { Calculation } from '../formula/calculation.ts';
import { sameText } from '../formula/coerce.ts';
import { tryParse } from '../formula/parse.ts';
import { Grid, MAX_COLUMNS, MAX_ROWS, type CellRange } from '../grid.ts';
import type { Workbook } from '../model.ts';
import { cellName, contains, intersection, parseCell, parseRange, parseRanges, rangeName } from '../refs.ts';
import * as edit from './index.ts';
import { isIn, type EditContext, type SheetCommand, type SheetSelection } from './selection.ts';
import { totalIn } from './table-cells.ts';
import { sheet, workbook } from './testing.ts';
import { textsIn } from './texts.ts';

const RUNS = Number(process.env['FUZZ'] ?? 10), FIRST = Number(process.env['SEED'] ?? 1);

function random(seed: number): (below: number) => number {
  return (below) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * below);
  };
}
type Dice = ReturnType<typeof random>;

const START = workbook([
  sheet('S', {
    A1: 'Name', B1: 'Area', C1: 'Sales', A2: 'x', B2: 'east', C2: 3, A3: 'y', B3: 'west', C3: 1,
    A4: 'z', B4: 'east', C4: '=C2+C3', A5: 'x', B5: 'east', C5: 3, H8: 'end',
    E1: '=SUM(C2:C5)', E2: '=T!B2*2', E3: { formula: 'C2:C3*2', array: 'E3:E4' },
    G1: 'Jan', G2: { value: 44_000, format: { number: 'yyyy-mm-dd' } },
  }, {
    merges: ['G4:H5'], conditions: [{ ranges: 'C2:C5', priority: 1, rule: { type: 'formula', formulas: ['C2>$E$1'] } }],
    validations: [{ ranges: 'B2:B9', type: 'list', formulas: ['"east,west"'] }],
    comments: [{ id: 'c', cell: 'C3', text: { blocks: [] } }], links: [{ range: 'A2', link: { url: 'https://example.com' } }],
  }),
  sheet('T', { A1: 'Item', B1: 'Price', A2: 'pen', B2: 2, A3: 'ink', B3: '=T1[@Item]', C3: '=SUM(T1[Price])', A6: '=S!C2', F1: 'hidden' }, {
    tables: [{ id: 't', name: 'T1', range: 'A1:B3', columns: [{ name: 'Item' }, { name: 'Price' }], filter: { range: 'A1:B3' } }],
  }),
], { names: [{ name: 'Rate', formula: 'S!$C$2' }], theme: OFFICE_THEME, styles: { Normal: { format: {} } } });

const fonts = fixedFonts();
type Command = (book: Workbook, on: SheetSelection, dice: Dice, context: EditContext) => {
  readonly ops: readonly Op[]; readonly selection?: unknown,
};

const pick = <T>(dice: Dice, from: readonly T[]): T => from[dice(from.length)]!;
function anyRange(dice: Dice): CellRange {
  const top = dice(9), left = dice(8);
  switch (dice(16)) {
    case 0: return { top, bottom: top + dice(2), left: 0, right: MAX_COLUMNS - 1 };
    case 1: return { left, right: left + dice(2), top: 0, bottom: MAX_ROWS - 1 };
    case 2: case 3: case 4: case 5: return { top, left, bottom: top, right: left };
    default: return { top, left, bottom: top + dice(4), right: left + dice(3) };
  }
}
function anySelection(book: Workbook, dice: Dice): SheetSelection {
  const ranges = Array.from({ length: dice(5) ? 1 : 2 }, () => anyRange(dice)), { top, left } = ranges[0]!;
  return edit.select(dice(book.sheets.length), ranges, { row: top, column: left });
}
const axis = (dice: Dice) => pick(dice, ['rows', 'columns'] as const);
const TEXTS = ['12', 'abc', '=A1+B2', '=SUM(A1:C3)', '1/2/2026', '50%', '=S!A1', '', "'x", '=T1[Price]', '=1+'];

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
  toggleFont: (book, on) => edit.toggleFont(book, on, 'italic'),
  applyStyle: (book, on) => edit.applyStyle(book, on, 'Normal'),
  changeDecimals: (book, on, dice) => edit.changeDecimals(book, on, dice(2) ? 1 : -1),
  setBorders: (book, on, dice) => edit.setBorders(
    book, on, dice(2) ? edit.outline({ style: 'thin' }) : edit.allBorders(dice(2) ? { style: 'thin' } : null),
  ),
  mergeCells: (book, on, dice) => edit.mergeCells(book, on, pick(dice, ['all', 'across', 'center'])),
  unmergeCells: (book, on) => edit.unmergeCells(book, on),
  setLink: (book, on) => edit.setLink(book, on, { url: 'https://example.org' }),
  removeLinks: (book, on) => edit.removeLinks(book, on),
  paste: (book, on, dice, context) => {
    const clip = edit.copy(book, anySelection(book, dice), context);
    const what = pick(dice, ['all', 'all', 'allWithWidths', 'values', 'formats', 'formulas', 'comments', 'validations'] as const);
    const how = { transpose: !dice(4), skipBlanks: !dice(4), link: !dice(8), ...(!dice(6) && { operation: '+' as const }) };
    return clip ? edit.paste(book, on, clip, { what, ...how }) : { ops: [] };
  },
  pasteText: (book, on, dice) => edit.pasteText(book, on, pick(dice, ['1\t2\n3\t4', 'x', '=A1\n"a\nb"'])),
  pasteHtml: (book, on) => edit.pasteHtml(book, on, '<table><tr><td colspan=2>a<td>1</table>'),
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
  replace: (book, on, _, context) => edit.replaceInCells(
    book, on, edit.findCells(book, on, { text: 'a' }, context), { text: 'a' }, { text: 'bb' }, context,
  ),
  createTable: (book, on, dice, context) => edit.createTable(book, on, dice(2) ? {} : { header: !dice(2) }, context),
  resizeTable: (book, on, dice) => edit.resizeTable(book, on, anyRange(dice)),
  toggleTotals: (book, on, _, context) => edit.toggleTotals(book, on, context),
  setTotal: (book, on, dice) => edit.setTotal(book, on, dice(2) ? { function: 'average' } : { label: 'All' }),
  toggleHeader: (book, on) => edit.toggleHeader(book, on),
  renameTable: (book, on, dice) => edit.renameTable(book, on, `Table_${dice(5)}`),
  convertToRange: (book, on) => edit.convertToRange(book, on),
  addName: (book, on, dice) => edit.addName(book, on, { name: `name_${dice(4)}` }),
  changeName: (book, on, dice) => edit.changeName(book, on, dice(3), { name: `other_${dice(4)}` }),
  removeName: (book, on, dice) => edit.removeName(book, on, dice(3)),
  namesFromEdges: (book, on, _, context) => edit.namesFromEdges(book, on, { top: true, left: true }, context),
  addCondition: (book, on, dice) => edit.addCondition(
    book, on, { rule: dice(2) ? { type: 'duplicates' } : { type: 'formula', formulas: [`=${on.active}>$C$3`] } },
  ),
  changeCondition: (book, on, dice) => edit.changeCondition(book, on, dice(2), { ranges: rangeName(anyRange(dice)) }),
  clearConditions: (book, on, dice) => edit.clearConditions(book, on, !dice(5)),
  setValidation: (book, on, dice) => edit.setValidation(book, on, dice(3) ? { type: 'custom', formulas: [`=${on.active}<>""`] } : null),
  addComment: (book, on, dice) => edit.addComment(
    book, on, { text: 'hm', author: pick(dice, ['Ann', 'Bob']), date: new Date(0) }, !dice(2),
  ),
  removeComment: (book, on, dice) => {
    const { comments = [] } = book.sheets[on.path[1] as number]!;
    return edit.removeComment(book, on, comments[dice(comments.length)]?.id ?? '');
  },
  addSheet: (book, on) => edit.addSheet(book, on),
  renameSheet: (book, on, dice) => edit.renameSheet(book, on, pick(dice, ['Data', "It's", 'S', 'x y'])),
  moveSheet: (book, on, dice) => edit.moveSheet(book, on, dice(4)),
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
  addSparklines: (book, on, dice) => edit.addSparklines(book, on, anyRange(dice)),
};

// ---- what must always be so ----

function* pairs<T>(items: readonly T[]): Generator<readonly [T, T]> {
  if (items.length > 500) return;          // takes too long
  for (const [i, a] of items.entries()) for (const b of items.slice(i + 1)) yield [a, b];
}

function* problems(book: Workbook): Generator<string> {
  const { sheets, names } = book;
  if (!sheets.some(({ state = 'visible' }) => state === 'visible')) yield 'no sheet can be seen';
  for (const [a, b] of pairs(sheets)) if (sameText(a.name, b.name) || a.id === b.id) yield `two sheets are ${a.name}`;
  for (const [a, b] of pairs([...sheets.flatMap(({ tables = [] }) => tables), ...names.filter((name) => name.sheet === undefined)])) {
    if (sameText(a.name, b.name)) yield `two things are called ${a.name}`;
  }
  for (const { name, sheet: scope, formula } of names) {
    if (scope !== undefined && !sheets.some(({ id }) => id === scope)) yield `${name} belongs to no sheet`;
    if (!tryParse(formula)) yield `${name} is ${formula}`;
  }
  for (const [i, sheet] of sheets.entries()) {
    const { name, grid, merges = [], tables = [], conditions = [], validations = [], comments = [], links = [], filter } = sheet;
    for (const { path, text, kind } of textsIn(sheets[i], ['sheets', i])) {
      const isRead = kind === 'title' ? true
        : kind === 'range' || kind === 'ranges' ? parseRanges(text).length > 0 && text.split(' ').every((part) => parseRange(part))
        : kind === 'point' ? parseCell(text)
        : tryParse(text);
      if (!isRead) yield `${name}: ${path.slice(2).join('/')} is ${text}`;
    }
    const areas = merges.map((text) => parseRange(text)!), lists = tables.map(({ range }) => parseRange(range)!);
    for (const area of areas) if (area.top === area.bottom && area.left === area.right) yield `${name}: only ${rangeName(area)} is merged`;
    for (const [a, b] of pairs(areas)) if (intersection(a, b)) yield `${name}: merged cells ${rangeName(a)} and ${rangeName(b)}`;
    for (const [a, b] of pairs(lists)) if (intersection(a, b)) yield `${name}: tables ${rangeName(a)} and ${rangeName(b)}`;
    for (const a of areas) {
      for (const b of lists) if (intersection(a, b)) yield `${name}: ${rangeName(a)} is merged in the table ${rangeName(b)}`;
    }
    for (const area of areas) {
      for (const [row, column, { value, formula }] of grid.cells(area)) {
        if ((row !== area.top || column !== area.left) && (value !== undefined || formula !== undefined)) {
          yield `${name}: ${cellName(row, column)} is under merged cells`;
        }
      }
    }
    for (const [t, { columns, header, totals, range, filter: own }] of tables.entries()) {
      const { top, left, right, bottom } = lists[t]!;
      if (columns.length !== right - left + 1) yield `${name}: ${range} has ${columns.length} columns`;
      if (bottom - top < (header === false ? 0 : 1) + (totals ? 1 : 0)) yield `${name}: ${range} has no rows`;
      if (new Set(columns.map((column) => column.name.toLowerCase())).size < columns.length) {
        yield `${name}: two columns of ${range} have the same name`;
      }
      if (header !== false) {
        for (const [c, column] of columns.entries()) {
          if (grid.cell(top, left + c)?.value !== column.name) {
            yield `${name}: the column ${column.name} of ${range} says ${JSON.stringify(grid.cell(top, left + c))}`;
          }
        }
      }
      for (const [c, column] of totals ? columns.entries() : []) {
        const { value, formula } = grid.cell(bottom, left + c) ?? {}, said = totalIn(tables[t]!, column);
        if (formula !== said.formula || (value !== said.value && String(value) !== said.value)) {
          yield `${name}: ${column.name} of ${range} has the total ${JSON.stringify(grid.cell(bottom, left + c))}`;
        }
      }
      if (own && !contains(lists[t]!, parseRange(own.range)!)) yield `${name}: ${range} is filtered at ${own.range}`;
      if (filter && intersection(lists[t]!, parseRange(filter.range)!)) {
        yield `${name}: ${filter.range} is filtered over the table ${range}`;
      }
    }
    for (const [a, b] of pairs(validations.map(({ ranges }) => parseRanges(ranges)))) {
      if (a.some((one) => b.some((other) => intersection(one, other)))) yield `${name}: two validations for a cell`;
    }
    for (const { ranges } of [...conditions, ...validations]) {
      for (const [a, b] of pairs(parseRanges(ranges))) if (intersection(a, b)) yield `${name}: ${ranges} overlap`;
    }
    for (const [a, b] of pairs(comments.filter(({ parent }) => parent === undefined))) {
      if (a.cell === b.cell) yield `${name}: two comments on ${a.cell}`;
    }
    for (const { parent, cell } of comments) {
      if (parent !== undefined && !comments.some((one) => one.id === parent && one.cell === cell)) {
        yield `${name}: an answer to nothing at ${cell}`;
      }
    }
    for (const [a, b] of pairs(links.map(({ range }) => parseRange(range)!))) {
      if (intersection(a, b)) yield `${name}: two links on ${rangeName(a)}`;
    }
    const arrays: CellRange[] = [];
    for (const [row, column, { formula, array }] of grid.cells()) {
      if (formula !== undefined && !tryParse(formula)) yield `${name}: ${cellName(row, column)} is =${formula}`;
      const area = array === undefined ? undefined : parseRange(array);
      if (array !== undefined && (!area || area.top !== row || area.left !== column)) {
        yield `${name}: ${cellName(row, column)} fills ${array}`;
      }
      if (area) arrays.push(area);
    }
    for (const [a, b] of pairs(arrays)) if (intersection(a, b)) yield `${name}: arrays ${rangeName(a)} and ${rangeName(b)}`;
    for (const a of arrays) {
      for (const [row, column, { formula }] of grid.cells(a)) {
        if (formula !== undefined && (row !== a.top || column !== a.left)) {
          yield `${name}: ${cellName(row, column)} is in the array ${rangeName(a)}`;
        }
      }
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
    cells: [...grid.cells({ top: 0, left: 0, bottom: MAX_ROWS - EDGE, right: MAX_COLUMNS - EDGE })],
  };
}
function difference(a: unknown, b: unknown, path = ''): string {
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return `${path} ${JSON.stringify(a)} and ${JSON.stringify(b)}`;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const [x, y] = [a, b].map((item) => (item as Record<string, unknown>)[key]);
    if (JSON.stringify(x) !== JSON.stringify(y)) return difference(x, y, `${path}/${key}`);
  }
  return path;
}

// Whole rows that were filled make everything after them slow.
const isLarge = ({ sheets }: Workbook): boolean => sheets.some(({ grid }) => {
  let count = 0;
  for (const _ of grid.cells()) if (++count > 2000) return true;
  return false;
});

const plain = (book: Workbook): unknown => JSON.parse(JSON.stringify(book));

function anyCommand(book: Workbook, dice: Dice): { readonly label: string; readonly result: ReturnType<Command>; readonly time: number } {
  const name = pick(dice, Object.keys(COMMANDS)), on = anySelection(book, dice), calculation = dice(3) ? new Calculation(book) : undefined;
  calculation?.calculate();
  const label = `${name} on ${book.sheets[on.path[1] as number]!.name}!${on.ranges}`, start = performance.now();
  if (process.env['TRACE']) process.stderr.write(`@${Math.round(start)} ${label} ${JSON.stringify(book).length}\n`);
  try {
    const result = COMMANDS[name]!(book, on, dice, { fonts, now: new Date(0), ...(calculation && { calculation }) });
    return { label, result, time: performance.now() - start };
  } catch (error) {
    throw new Error(`${label}: ${String(error)}`, { cause: error });
  }
}

// Nothing if all is well with what a command did.
function* mistakes(book: Workbook, { ops, selection }: ReturnType<Command>): Generator<string> {
  const next = applyAll(book, ops);
  const isSame = (a: Workbook, b: Workbook): boolean => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
  yield* problems(next);
  if (selection) yield* badSelection(next, selection as SheetSelection);
  const shared = new edit.SharedWorkbook(book, 1), { change } = shared.commit(ops);
  if (!isSame(shared.document, next)) yield `a shared workbook differs: ${difference(sorted(next), sorted(shared.document))}`;
  if (change.ops.length) shared.toggle([1], true);
  if (!isSame(shared.document, book)) yield `not undone: ${difference(sorted(book), sorted(shared.document))}`;
}

test(`${RUNS} random sessions leave workbooks that are right`, () => {
  const found = new Map<string, string>(); // the first of each kind
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const dice = random(seed), done: string[] = [];
    let book: Workbook = START;
    for (let step = 0; step < 25; step++) {
      const { label, result, time } = anyCommand(book, dice);
      const wrong = time > 2000 ? ['takes very long'] : []; // whole columns are not a million cells
      if (!result.ops.length && !wrong.length) continue;
      done.push(label);
      wrong.push(...mistakes(book, result));
      for (const mistake of wrong) {
        const kind = `${label.split(' ')[0]}: ${mistake.replace(/[A-Z]+\d+(:[A-Z]+\d+)?|\d+/g, '')}`;
        if (!found.has(kind)) found.set(kind, `seed ${seed}, step ${step}: ${done.slice(-3).join(', then ')}: ${mistake}`);
      }
      if (wrong.length) break;
      const next = applyAll(book, result.ops);
      if (!isLarge(next)) book = next;
    }
  }
  expect([...found.values()]).toEqual([]);
}, 4_000 * RUNS);

test(`${RUNS} random sessions of two people end the same`, () => {
  const start = plain(START);
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const dice = random(seed), people = [1, 2].map((client) => edit.editWorkbook<SheetSelection>(START, { client })), done: string[] = [];
    for (let step = 0; step < 30; step++) {
      const who = dice(2), me = people[who]!;
      if (!dice(5)) me.merge(JSON.parse(JSON.stringify(people[1 - who]!.changes(me.version))));
      else if (!dice(6)) me.undo();
      else {
        const { label, result } = anyCommand(me.document, dice);
        if (isLarge(applyAll(me.document, result.ops))) continue;
        done.push(`${who}: ${label}`);
        me.apply(result.ops, result.selection ? { selection: (result as SheetCommand).selection } : {});
      }
    }
    const meet = (): void => {
      for (const from of people) for (const to of people) if (from !== to) to.merge(JSON.parse(JSON.stringify(from.changes(to.version))));
      expect(plain(people[1]!.document), `seed ${seed}: ${done.join(', then ')}`).toEqual(plain(people[0]!.document));
    };
    meet();
    for (const person of people) while (person.canUndo) person.undo();
    meet();
    expect(plain(people[0]!.document), `seed ${seed}, all undone`).toEqual(start);
  }
}, 4_000 * RUNS);
