// Whether what the commands of sheets/edit do to a workbook is still there after saving: the counterpart of edits-kept.corpus.ts,
// which types into texts. Each workbook gets one of everything, is saved in its own format, or in others one after the other, and
// is opened again. Counts by command what is gone or different, with the first files it happened in, and whether the format said so.
//
//   ./dev node test/cells-kept.corpus.ts [part of a path] [--every 1] [--from 0] [--formats xlsx,ods] [--as ods,xlsx] [--only sort,filter]
//     [--cells 50000] [--show 3] [--minutes 18]
//   --exact: each difference by itself, with its file, its place, what was expected and what is there
//   --new: a small new workbook in each format instead of the corpus. That is quick: ./dev light node test/cells-kept.corpus.ts --new
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { resolveColor, toHex, type Color } from '../src/core/color.ts';
import { applyAll, type Op } from '../src/core/document/op.ts';
import { equal } from '../src/core/equal.ts';
import { DocumentError } from '../src/core/error.ts';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import { shape } from '../src/core/drawing/edit/index.ts';
import { plainText, type RichText } from '../src/core/text/text.ts';
import { read, write, type Workbook, type WorkbookFormat } from '../src/index.ts';
import { createWorkbook } from '../src/sheets/create.ts';
import * as edit from '../src/sheets/edit/index.ts';
import { resolveFormat } from '../src/sheets/format.ts';
import { calculate } from '../src/sheets/formula/index.ts';
import { formatValue } from '../src/sheets/number/index.ts';
import { plainValue } from '../src/sheets/layout/environment.ts';
import type { Cell, CellFormat, ConditionalRule, Sheet } from '../src/sheets/model.ts';
import { cellName, parseCell, parseRange, parseRanges, rangeName, rangesName } from '../src/sheets/refs.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';

const { values, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true,
  options: {
    every: { type: 'string', default: '1' }, from: { type: 'string', default: '0' }, show: { type: 'string', default: '3' },
    formats: { type: 'string', default: 'xlsx,xlsm,xltx,xls,xlsb,ods' }, as: { type: 'string' }, only: { type: 'string' },
    cells: { type: 'string', default: '50000' }, minutes: { type: 'string', default: '18' }, exact: { type: 'boolean', default: false }, new: { type: 'boolean', default: false },
  },
});

// ---- what is done ----

// Where there is room: below everything in a sheet of the file, and in one of our own.
interface Room {
  readonly own: number;                    // the index of the sheet
  readonly top: number;                    // its first free row, as people count
  readonly middle: number;                 // a row among its content, and a column
  readonly between: number;
  readonly right: number;                  // its first free column
  readonly lists: number;                  // the index of our sheet
}
interface Trial {
  readonly name: string;
  readonly does: (book: Workbook, room: Room) => readonly Op[];
  readonly looks: (book: Workbook, room: Room, formats: readonly WorkbookFormat[]) => unknown; // at what came of it, without what a format may choose: ids, orders
  readonly said: RegExp;                   // in a warning, if a format cannot hold it
}

const fonts = fixedFonts(), RED = { rgb: 'FF0000' }, BLUE = { rgb: '0000FF' }, DATE = '2026-03-01T10:00:00.000Z';
const LISTS = 'Kept lists', letter = (column: number): string => cellName(0, column).slice(0, -1);

// Several commands, each on what the last one left.
function all(book: Workbook, steps: readonly ((book: Workbook) => { readonly ops: readonly Op[] })[]): readonly Op[] {
  const ops: Op[] = [];
  for (const step of steps) {
    const { ops: next } = step(book);
    ops.push(...next);
    book = applyAll(book, next);
  }
  return ops;
}
const typed = (sheet: number, cells: Readonly<Record<string, string>>) => (book: Workbook) =>
  ({ ops: all(book, Object.entries(cells).map(([at, text]) => (now) => edit.enterText(now, edit.select(sheet, at), text))) });

const cellAt = (sheet: Sheet | undefined, at: string): Cell | undefined => {
  const { row, column } = parseCell(at)!;
  return sheet?.grid.cell(row, column);
};
// What cells say, by their names.
const said = (sheet: Sheet | undefined, ranges: string): Record<string, unknown> => Object.fromEntries(parseRanges(ranges).flatMap((range) =>
  Array.from(sheet?.grid.cells(range) ?? [], ([row, column, { value, formula }]) => [cellName(row, column), formula === undefined ? plainValue(value) : `=${formula}`])
    .filter(([, value]) => value !== undefined && value !== '')));
const formatAt = (book: Workbook, sheet: number, at: string): CellFormat => {
  const { row, column } = parseCell(at)!, { grid } = book.sheets[sheet]!;
  return resolveFormat(book, grid.cell(row, column)?.format ?? grid.row(row)?.format ?? grid.column(column)?.format);
};
const covers = (ranges: string, at: string): boolean => {
  const { row, column } = parseCell(at)!;
  return parseRanges(ranges).some(({ top, left, bottom, right }) => row >= top && row <= bottom && column >= left && column <= right);
};
// The things of a list that belong to cells, by cell.
const byCell = <T>(cells: readonly string[], list: readonly T[] | undefined, rangesOf: (item: T) => string, look: (item: T) => unknown): unknown =>
  Object.fromEntries(cells.map((at) => [at, (list ?? []).filter((item) => covers(rangesOf(item), at)).map(look)]));
const textOf = (text: RichText | string | undefined): string | undefined => (typeof text === 'object' ? plainText(text) : text);

const FORMATS: readonly CellFormat[] = [
  { font: { bold: true, italic: true, size: 14, color: RED } }, { font: { underline: 'double', strike: 'single' } }, { font: { font: { latin: 'Courier New' }, script: 'super' } },
  { fill: { type: 'pattern', pattern: 'solid', color: { rgb: 'FFFF00' } } }, { fill: { type: 'pattern', pattern: 'lightGrid', color: RED, background: { rgb: 'FFFF00' } } },
  { borders: { left: { style: 'thin', color: RED }, bottom: { style: 'double', color: BLUE } } }, { borders: { diagonal: { style: 'medium', color: RED }, diagonalUp: true } },
  { align: { horizontal: 'center', vertical: 'top', wrap: true } }, { align: { horizontal: 'right', indent: 2 } }, { align: { rotation: 45 } },
  { align: { rotation: 'stacked' } }, { align: { shrink: true, vertical: 'center' } }, { locked: false }, { formulaHidden: true },
];
const NUMBERS = ['0.00', '#,##0.00 [$€-407];[Red]-#,##0.00 [$€-407]', '0.0%', 'yyyy-mm-dd hh:mm', '# ?/?', '"about "0" kg"', '0.00E+00', '@', '[h]:mm:ss', '[<100]0.0;0;@" (text)"'];
const RULES: readonly ConditionalRule[] = [
  { type: 'cell', operator: 'between', formulas: ['1', '5'] }, { type: 'formula', formulas: ['$A$1>LEN("x")'] }, { type: 'text', operator: 'contains', text: 'ab' },
  { type: 'duplicates' }, { type: 'top', rank: 3, bottom: true }, { type: 'average', below: true }, { type: 'blanks' },
  { type: 'scale', stops: [{ at: { type: 'min' }, color: RED }, { at: { type: 'percentile', value: '50' }, color: BLUE }, { at: { type: 'max' }, color: { rgb: '00FF00' } }] },
  { type: 'bar', min: { type: 'min' }, max: { type: 'number', value: '10' }, color: BLUE },
  { type: 'icons', set: '3TrafficLights1', thresholds: [{ type: 'percent', value: '0' }, { type: 'percent', value: '33' }, { type: 'percent', value: '67' }] },
];
// Some kinds may come with a formula that says the same, or be nothing but that formula.
function lookOf(rule: ConditionalRule): unknown {
  switch (rule.type) {
    case 'scale': return rule.stops;
    case 'icons': return { set: rule.set, thresholds: rule.thresholds };
    case 'bar': return { min: rule.min, max: rule.max, color: rule.color };
    case 'text': return { type: rule.type, operator: rule.operator, text: rule.text };
    case 'blanks': return 'blanks';
    case 'formula': return /^LEN\(TRIM\(\w+\)\)=0$/.test(rule.formulas[0]!) ? 'blanks' : rule;
    default: return rule;
  }
}

const row = (room: Room, below: number): number => room.top + below;
const inRow = (room: Room, below: number, count: number): string[] => Array.from({ length: count }, (_, i) => `${letter(i)}${row(room, below)}`);

const TRIALS: readonly Trial[] = [
  // Those that move what the file had come first, and look at it afterwards.
  {
    name: 'insert and delete rows', said: /rows/i,
    does: (book, { own, middle }) => all(book, [
      (now) => edit.insertLines(now, edit.select(own, `${middle}:${middle + 1}`), 'rows'),
      (now) => edit.deleteLines(now, edit.select(own, `${middle + 4}:${middle + 4}`), 'rows'),
    ]),
    looks: ({ sheets }, { own, middle }) => said(sheets[own], `${Math.max(1, middle - 3)}:${middle + 12}`),
  }, {
    name: 'insert and delete columns', said: /columns/i,
    does: (book, { own, between }) => all(book, [
      (now) => edit.insertLines(now, edit.select(own, `${letter(between)}:${letter(between)}`), 'columns'),
      (now) => edit.deleteLines(now, edit.select(own, `${letter(between + 2)}:${letter(between + 2)}`), 'columns'),
    ]),
    looks: ({ sheets }, { own, between, top }) => said(sheets[own], rangeName({ top: 0, left: Math.max(0, between - 2), bottom: Math.min(top, 60), right: between + 4 })),
  }, {
    name: 'rename a sheet', said: /sheet/i,
    does: (book, { own }) => edit.renameSheet(book, edit.select(own, 'A1'), "It's kept").ops,
    looks: ({ sheets }, { own }) => sheets[own]?.name,
  }, {
    name: 'add, hide and color sheets', said: /sheet|tab/i,
    does: (book, { lists }) => all(book, [
      (now) => edit.addSheet(now, edit.select(lists - 1, 'A1'), { at: lists, name: LISTS }),
      (now) => edit.addSheet(now, edit.select(lists, 'A1'), { at: lists + 1, name: 'Kept hidden' }),
      (now) => edit.showSheets(now, edit.select(lists, 'A1'), [lists + 1], false),
      (now) => edit.setTabColor(now, edit.select(lists, 'A1'), RED),
    ]),
    looks: ({ sheets }, { lists }) => sheets.slice(lists, lists + 2).map(({ name, state = 'visible', tabColor }) => ({ name, state, tabColor })),
  },
  // Into free cells of the file's own sheet.
  {
    name: 'value', said: /text|value|cells/i,
    does: (book, room) => typed(room.own, Object.fromEntries(inRow(room, 0, 8).map((at, i) =>
      [at, ['12.5', 'Grüße 東京 <&> "x"', 'TRUE', '2026-03-01', '#N/A', 'two\nlines', "'007", ' spaces  in it '][i]!])))(book).ops,
    looks: ({ sheets }, room) => said(sheets[room.own], inRow(room, 0, 8).join(' ')),
  }, {
    name: 'rich text', said: /text|look/i,
    does: (_, room) => [{ path: ['sheets', room.own, 'grid'], edit: { cells: [[row(room, 1) - 1, 0, {
      value: { blocks: [{ type: 'paragraph', props: {}, content: [{ type: 'text', text: 'plain ', props: {} }, { type: 'text', text: 'bold', props: { bold: true, color: RED } }] }] },
    }]] } }],
    looks: (book, room) => {
      const [name] = inRow(room, 1, 1), value = cellAt(book.sheets[room.own], name!)?.value, own = formatAt(book, room.own, name!).font?.bold ?? false;
      return typeof value === 'object' && 'blocks' in value
        ? value.blocks.flatMap((block) => ('content' in block ? block.content : []))
          .map((one) => ('text' in one ? { text: one.text, bold: one.props?.bold ?? own, isRed: equal(one.props?.color, RED) } : one))
        : value;
    },
  }, {
    name: 'formula', said: /formula|function/i,
    does: (book, room) => {
      const first = inRow(room, 0, 1)[0]!, texts = [
        `=SUM(${first},$A$1:B$2)*2`, `='${LISTS}'!A2&"x"`, `=IFERROR(VLOOKUP(1,'${LISTS}'!$A$1:$D$7,2,FALSE),"")`, '=SUMIFS(A:A,B:B,">3")', '=TEXTJOIN(",",TRUE,A1:A3)',
        `=XLOOKUP(1,A1:A3,B1:B3,"none")`, '=-2^2+50%', '=LET(x,2,x*3)',
      ];
      return all(book, [
        typed(room.own, Object.fromEntries(inRow(room, 2, texts.length).map((at, i) => [at, texts[i]!]))),
        (now) => edit.enterText(now, edit.select(room.own, `A${row(room, 3)}:A${row(room, 4)}`), '=A1:A2*2', { array: true }),
      ]);
    },
    looks: ({ sheets }, room) => ({ ...said(sheets[room.own], inRow(room, 2, 8).join(' ')), array: [cellAt(sheets[room.own], `A${row(room, 3)}`)].map((cell) => ({ formula: cell?.formula, array: cell?.array })) }),
  }, {
    name: 'format', said: /look|font|border|fill|pattern|align|rotat/i,
    does: (book, room) => all(book, FORMATS.map((format, i) => (now) => edit.formatCells(now, edit.select(room.own, inRow(room, 5, i + 1)[i]!), format))),
    looks: (book, room) => Object.fromEntries(FORMATS.map((format, i) => [JSON.stringify(format), only(format, formatAt(book, room.own, inRow(room, 5, i + 1)[i]!))])),
  }, {
    name: 'number format', said: /number/i,
    does: (book, room) => all(book, NUMBERS.map((number, i) => (now) => edit.formatCells(now, edit.select(room.own, inRow(room, 6, i + 1)[i]!), { number }))),
    looks: (book, room) => Object.fromEntries(NUMBERS.map((number, i) => {
      const own = formatAt(book, room.own, inRow(room, 6, i + 1)[i]!).number ?? 'General';
      return [number, Object.fromEntries([1234.567, -5.25, 0, 150, 'text'].map((value) => [`as ${value}`, formatValue(value, own).text]))];
    })),
  }, {
    name: 'named style', said: /styles?\b/i,
    does: (book, room) => edit.applyStyle(book, edit.select(room.own, `A${row(room, 7)}`), 'Good').ops,
    looks: (book, room) => cellAt(book.sheets[room.own], `A${row(room, 7)}`)?.format?.style,
  }, {
    name: 'merge', said: /merge/i,
    does: (book, room) => all(book, [typed(room.own, { [`A${row(room, 8)}`]: 'merged' }), (now) => edit.mergeCells(now, edit.select(room.own, `A${row(room, 8)}:C${row(room, 9)}`), 'center')]),
    looks: ({ sheets }, room) => sheets[room.own]?.merges?.filter((merge) => covers(merge, `A${row(room, 8)}`)),
  }, {
    name: 'link', said: /link/i,
    does: (book, room) => all(book, [
      typed(room.own, { [`A${row(room, 10)}`]: 'web', [`B${row(room, 10)}`]: 'here' }),
      (now) => edit.setLink(now, edit.select(room.own, `A${row(room, 10)}`), { url: 'https://example.org/a?b=1&c=2#d', tooltip: 'a tip' }),
      (now) => edit.setLink(now, edit.select(room.own, `B${row(room, 10)}`), { anchor: `'${LISTS}'!B2` }),
    ]),
    looks: ({ sheets }, room) => byCell(inRow(room, 10, 2), sheets[room.own]?.links, ({ range }) => range, ({ link: { url, anchor, tooltip } }) => ({ url, anchor, tooltip })),
  }, {
    name: 'comment', said: /comment|notes?\b|thread/i,
    does: (book, room) => all(book, [
      (now) => edit.addComment(now, edit.select(room.own, `A${row(room, 11)}`), { text: 'a note', author: 'Ann' }, false),
      (now) => edit.addComment(now, edit.select(room.own, `C${row(room, 11)}`), { text: 'a question', author: 'Ann', date: new Date(DATE) }),
      (now) => edit.addComment(now, edit.select(room.own, `C${row(room, 11)}`), { text: 'an answer', author: 'Bob', date: new Date(DATE) }),
    ]),
    looks: (book, room) => byCell([`A${row(room, 11)}`, `C${row(room, 11)}`], book.sheets[room.own]?.comments, ({ cell }) => cell, ({ text, author, threaded, parent }) =>
      ({ text: textOf(text), author: author && (book.people?.[author] ?? author), threaded: threaded ?? false, isAnswer: parent !== undefined })),
  }, {
    name: 'validation', said: /validation/i,
    does: (book, room) => all(book, ([
      { type: 'list', formulas: ['"east,west"'], error: { style: 'warning', title: 'Oh', message: 'Not there' } }, { type: 'list', formulas: [`='${LISTS}'!$B$2:$B$7`], dropdown: false },
      { type: 'whole', operator: 'between', formulas: ['1', '10'], prompt: { title: 'How many', message: '1 to 10' } }, { type: 'date', operator: 'greaterThan', formulas: ['46000'], allowBlank: true },
      { type: 'textLength', operator: 'lessThan', formulas: ['5'] }, { type: 'custom', formulas: [`=ISNUMBER(F${row(room, 12)})`] },
    ] satisfies edit.NewValidation[]).map((validation, i) => (now) => edit.setValidation(now, edit.select(room.own, inRow(room, 12, 6)[i]!), validation))),
    looks: ({ sheets }, room) => byCell(inRow(room, 12, 6), sheets[room.own]?.validations, ({ ranges }) => ranges, ({ type, operator, formulas, allowBlank = false, dropdown = true, error, prompt }) =>
      ({ type, ...(type !== 'list' && type !== 'custom' && { operator: operator ?? 'between' }), formulas, allowBlank, dropdown, error: error && { style: error.style ?? 'stop', title: error.title, message: error.message }, prompt: prompt && { title: prompt.title, message: prompt.message } })),
  }, {
    name: 'conditional format', said: /condition|rule|color scale|data bar|icon/i,
    does: (book, room) => all(book, RULES.map((rule, i) => (now) => edit.addCondition(
      now, edit.select(room.own, `${letter(i)}${row(room, 13)}:${letter(i)}${row(room, 16)}`), { rule, ...(!['scale', 'bar', 'icons'].includes(rule.type) && { format: { font: { bold: true, color: RED } } }) },
    ))),
    looks: ({ sheets }, room) => Object.fromEntries(RULES.map((rule, i) => [rule.type, (sheets[room.own]?.conditions ?? [])
      .filter(({ ranges }) => covers(ranges, `${letter(i)}${row(room, 14)}`)).toSorted((a, b) => a.priority - b.priority).map((one) => ({ rule: lookOf(one.rule), format: one.format && { font: only({ bold: true, color: RED }, one.format.font ?? {}) } }))])),
  }, {
    name: 'height, width and what is hidden', said: /height|width|hidden|row|column/i,
    does: (book, room) => all(book, [
      (now) => edit.setSize(now, edit.select(room.own, `A${row(room, 17)}`), 'rows', 33), (now) => edit.hideLines(now, edit.select(room.own, `A${row(room, 18)}`), 'rows'),
      (now) => edit.setSize(now, edit.select(room.own, `${letter(room.right)}1`), 'columns', 23.5), (now) => edit.hideLines(now, edit.select(room.own, `${letter(room.right + 1)}1`), 'columns'),
      (now) => edit.groupLines(now, edit.select(room.own, `A${row(room, 20)}:A${row(room, 21)}`), 'rows'),
    ]),
    looks: ({ sheets }, room) => {
      const grid = sheets[room.own]?.grid, line = (below: number) => grid?.row(row(room, below) - 1);
      return {
        height: line(17)?.height, hiddenRow: line(18)?.hidden ?? false, width: grid?.column(room.right)?.width, hiddenColumn: grid?.column(room.right + 1)?.hidden ?? false,
        levels: [line(20)?.level, line(21)?.level, line(22)?.level ?? 0],
      };
    },
  }, {
    name: 'defined name', said: /\bnames?\b/i,
    does: (book, room) => all(book, [
      (now) => edit.addName(now, edit.select(room.own, `A${room.top}`), { name: 'Kept_cell', comment: 'what it is' }),
      (now) => edit.addName(now, edit.select(room.own, `A${room.top}`), { name: 'Kept_rate', formula: '=0.19' }),
      (now) => edit.addName(now, edit.select(room.own, `B${room.top}`), { name: 'Kept_here', scope: now.sheets[room.own]!.id }),
      (now) => edit.addName(now, edit.select(room.own, `B${room.top}`), { name: 'Kept_left', formula: `=A${room.top}` }),
    ]),
    looks: ({ names, sheets }) => Object.fromEntries(['Kept_cell', 'Kept_rate', 'Kept_here', 'Kept_left'].map((name) =>
      [name, names.filter((one) => one.name === name).map(({ formula, comment, sheet }) => ({ formula, comment, scope: sheet && sheets.findIndex(({ id }) => id === sheet) }))])),
  }, {
    name: 'page and panes', said: /page|print|pane|freez|title|break|header/i,
    does: (book, room) => all(book, [
      (now) => edit.freezePanes(now, edit.select(room.own, 'B3')), (now) => edit.setPrintArea(now, edit.select(room.own, `A1:H${room.top + 20}`), 'set'),
      (now) => edit.setPrintTitles(now, edit.select(room.own, 'A1'), { rows: [0, 1] }),
      (now) => edit.setPage(now, edit.select(room.own, 'A1'), { landscape: true, scale: 0.8, headerFooter: { oddHeader: '&L&"Arial,Bold"left&Rpage &P of &N' }, rowBreaks: [5] }),
    ]),
    looks: (book, { own }) => {
      // Text in the usual font of the cells looks the same whether the font is named or not.
      const isUsual = resolveFormat(book, undefined).font?.font?.latin === 'Arial', header = book.sheets[own]!.page?.headerFooter?.oddHeader;
      const sheet = book.sheets[own]!, { view, page } = sheet, id = (name: string) => book.names.filter((one) => one.name.toLowerCase() === `_xlnm.${name}` && one.sheet === sheet.id).map(({ formula }) => formula.replaceAll('$', ''));
      return {
        frozen: [view?.frozenRows ?? 0, view?.frozenColumns ?? 0], area: id('print_area'), titles: id('print_titles'),
        landscape: page?.landscape ?? false, scale: page?.scale, header: isUsual ? header?.replace('&"Arial,Bold"', '&B') : header, breaks: page?.rowBreaks?.includes(5) ?? false,
      };
    },
  },
  // In a sheet of our own.
  {
    name: 'sort', said: /sort/i,
    does: (book, { lists }) => all(book, [
      typed(lists, Object.fromEntries([['Name', 'Area', 'Amount', 'When'], ['pen', 'east', '3', '2026-01-05'], ['ink', 'west', '1', '2026-01-04'], ['cap', 'east', '7', '2026-01-03'],
        ['nib', 'north', '2', '2026-01-02'], ['box', 'west', '9', '2026-01-01'], ['tip', 'east', '5', '2026-02-01']].flatMap((line, r) => line.map((text, c) => [cellName(r, c), text])))),
      (now) => edit.sortCells(now, edit.select(lists, 'A1:D7'), [{ at: 1 }, { at: 2, descending: true }], { header: true }),
    ]),
    looks: ({ sheets }, { lists }) => said(sheets[lists], 'A1:D7'),
  }, {
    name: 'filter', said: /filter/i,
    does: (book, { lists }) => all(book, [
      (now) => edit.toggleFilter(now, edit.select(lists, 'A1:D7')),
      (now) => edit.filterColumn(now, edit.select(lists, 'A1:D7'), 1, { type: 'values', values: ['east', 'north'] }),
      (now) => edit.filterColumn(now, edit.select(lists, 'A1:D7'), 2, { type: 'custom', and: true, conditions: [{ operator: 'greaterThan', value: '2' }, { operator: 'lessThan', value: '7' }] }),
    ]),
    looks: ({ sheets }, { lists }) => ({ filter: sheets[lists]?.filter && { range: sheets[lists].filter.range, columns: sheets[lists].filter.columns }, hidden: [1, 2, 3, 4, 5, 6].filter((line) => sheets[lists]?.grid.row(line)?.hidden) }),
  }, {
    name: 'table', said: /table/i,
    does: (book, { lists }) => all(book, [
      typed(lists, { F1: 'Item', G1: 'Price', F2: 'pen', G2: '2', F3: 'ink', G3: '4' }),
      (now) => edit.createTable(now, edit.select(lists, 'F1:G3'), { header: true, name: 'Kept_table', style: 'TableStyleLight9' }),
      (now) => edit.enterText(now, edit.select(lists, 'H2'), '=[@Price]*2'), (now) => edit.toggleTotals(now, edit.select(lists, 'F2')),
      (now) => edit.setTotal(now, edit.select(lists, 'G4'), { function: 'average' }),
      typed(lists, { J1: '=SUM(Kept_table[Price])' }),
    ]),
    looks: ({ sheets }, { lists }, formats) => ({
      table: sheets[lists]?.tables?.filter(({ name }) => name === 'Kept_table').map(({ range, columns, totals = false, style }) =>
        ({ range, totals, columns: columns.map(({ name, formula, totalsFunction }) => ({ name, formula: formula && byCells(formula, 2), totalsFunction })), style: style?.name, stripes: style?.rowStripes })),
      // Formulas that name the table may have become ones that name its cells.
      cells: Object.fromEntries(Object.entries(said(sheets[lists], 'F1:J4')).map(([at, value]) => [at, typeof value !== 'string' ? value : byCells(value, Number(at.slice(1)), formats.includes('xls'))])),
    }),
  }, {
    name: 'chart', said: /chart/i,
    does: (book, { lists }) => edit.insertChart(book, edit.select(lists, 'A1:C7'), 'column', { fonts, title: 'Kept title' }).ops,
    looks: ({ sheets }, { lists }) => sheets[lists]?.drawings?.flatMap(({ drawing }) => (drawing.type !== 'chart' ? [] : [{
      title: textOf(drawing.chart.title?.text), plots: drawing.chart.plots.map(({ type, grouping = 'clustered', horizontal = false }) => ({ type, grouping, horizontal })),
      series: drawing.chart.series.map(({ name, categories, values: data }) => [name, categories, data].map((one) => one?.formula?.replaceAll('$', ''))),
    }])),
  }, {
    name: 'shape', said: /shape|drawing/i,
    does: (book, { lists }) => edit.insertDrawings(book, lists, [shape('ellipse', { x: 300, y: 200, width: 90, height: 40 })], fonts).ops,
    looks: ({ sheets }, { lists }) => sheets[lists]?.drawings?.flatMap(({ drawing, anchor }) => (drawing.type !== 'shape' ? [] : [{ geometry: drawing.geometry, anchor }])),
  }, {
    name: 'sparklines', said: /sparkline/i,
    does: (book, { lists }) => edit.addSparklines(book, edit.select(lists, 'L2:L3'), parseRange('C2:D3')!).ops,
    looks: ({ sheets }, { lists }) => sheets[lists]?.sparklines?.map(({ type, lines }) => ({ type, lines })),
  }, {
    name: 'protect a sheet', said: /protect/i,
    does: (book, { lists }) => edit.protectSheet(book, edit.select(lists, 'A1'), ['sort', 'formatCells']).ops,
    looks: ({ sheets }, { lists }) => sheets[lists]?.protection && { allowed: [...sheets[lists].protection.allowed].sort() },
  }, {
    name: 'view', said: /view|zoom|grid ?lines/i,
    does: (book, { lists }) => edit.setView(book, edit.select(lists, 'A1'), { gridLines: false, zoom: 1.5, zeros: false }).ops,
    looks: ({ sheets }, { lists }) => ({ gridLines: sheets[lists]?.view?.gridLines ?? true, zoom: sheets[lists]?.view?.zoom ?? 1, zeros: sheets[lists]?.view?.zeros ?? true }),
  },
];

// What is done in sheets of our own, which some formats have no room for.
const OWN: readonly string[] = ['add, hide and color sheets', ...TRIALS.slice(TRIALS.findIndex(({ name }) => name === 'sort')).map(({ name }) => name)];

// A formula with the cells of our table in place of their names.
const byCells = (formula: string, row: number, xls = false): string => formula.replace(/(?:Kept_table\[\[#This Row\],\[Price\]\]|\[@Price\])/g, `$G${row}`)
  // Excel 97–2003 recognizes totals by their relative ranges. The reference in J1 stays absolute.
  .replaceAll('Kept_table[Price]', xls && row === 4 ? 'G2:G3' : '$G$2:$G$3')
  .replaceAll('Kept_table[Column1]', xls && row === 4 ? 'H2:H3' : '$H$2:$H$3');

// Of something only what was asked for.
function only(asked: object, of: object): unknown {
  return Object.fromEntries(Object.entries(asked).map(([key, value]) => {
    const now = (of as Record<string, unknown>)[key];
    return [key, typeof value === 'object' && value !== null && typeof now === 'object' && now !== null ? only(value, now) : now];
  }));
}

// ---- what came of it ----

interface Difference { readonly place: string; readonly expected: unknown; readonly result: unknown }

// Lengths are rounded, each format in its own way.
const isClose = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(0.3, Math.abs(a) * 0.005) && Number.isInteger(a) === Number.isInteger(b) || Math.abs(a - b) < 1e-9 * Math.abs(a);
function* differences(expected: unknown, result: unknown, place = '', isLength = false): Generator<Difference> {
  if (typeof expected === 'object' && expected !== null && typeof result === 'object' && result !== null) {
    const keys = Array.isArray(expected) && Array.isArray(result) ? Array.from({ length: Math.max(expected.length, result.length) }, (_, i) => String(i)) : [...new Set([...Object.keys(expected), ...Object.keys(result)])];
    for (const key of keys) {
      yield* differences((expected as Record<string, unknown>)[key], (result as Record<string, unknown>)[key], place ? `${place} › ${key}` : key, isLength || /width|height|^d[xy]$/i.test(key));
    }
  } else if (typeof expected === 'number' && typeof result === 'number' && isLength ? !(isClose(expected, result) || Math.abs(expected - result) <= 0.3) : expected !== result) yield { place, expected, result };
}

interface Count { count: number; readonly files: Set<string>; readonly example: string }
const silent = new Map<string, Count>(), warned = new Map<string, Count>(), failed = new Map<string, Count>(), heard = new Map<string, Count>(), before = new Map<string, Count>();
const add = (to: Map<string, Count>, what: string, file: string, example = ''): void => {
  const entry = to.get(what) ?? { count: 0, files: new Set<string>(), example };
  entry.count++;
  entry.files.add(file);
  to.set(what, entry);
};
const brief = (value: unknown): string => (JSON.stringify(value) ?? 'nothing').slice(0, 220);
// Without what is different in each file.
const general = (place: string): string => place.replace(/\b[A-Z]{1,3}\d+\b/g, '#').slice(0, 150);

// Colors as they look, whether by name or from a palette, and what refers to a row of a table in the longer of its two forms.
function plain(book: Workbook, value: unknown): unknown {
  if (typeof value === 'string') return value.replace(/(?<![\w\]])\[@(\w+)\]/g, 'Kept_table[[#This Row],[$1]]');
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map((one) => plain(book, one));
  const { palette, theme } = book;
  if (['rgb', 'indexed', 'theme', 'preset', 'system'].some((key) => key in value)) return toHex(resolveColor(value as Color, { theme: theme.colors, ...(palette && { palette }) }));
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, plain(book, one)]));
}

async function saved(book: Workbook, formats: readonly WorkbookFormat[]): Promise<{ readonly book: Workbook; readonly warnings: readonly string[] }> {
  const warnings: string[] = [];
  for (const format of formats) {
    const again = await read(await write(book, format, { onWarning: ({ message }) => { warnings.push(message); } }), { name: `x.${format}` });
    if (again.kind !== 'sheets') throw new TypeError(`${format} was read as ${again.kind}`);
    book = again;
  }
  return { book, warnings };
}

function roomIn(book: Workbook): Room | undefined {
  const own = book.sheets.findIndex(({ type = 'worksheet', state = 'visible' }) => type === 'worksheet' && state === 'visible');
  if (own < 0) return undefined;
  const { bottom = 0, right = 0 } = book.sheets[own]!.grid.used ?? {};
  // As much as fits into the smallest of the formats.
  if (bottom > 65_000 || right > 240 || book.sheets.length > 200) return undefined;
  return { own, top: bottom + 4, middle: Math.max(2, Math.floor(bottom / 2)), between: Math.max(1, Math.floor(right / 2)), right: Math.max(right + 2, 16), lists: book.sheets.length };
}

// For formats that have only results, and only one sheet: that is what can be expected of them.
const ONLY_RESULTS: readonly string[] = ['csv', 'tsv', 'dif', 'dbf', 'html'];
async function withResultsOnly(book: Workbook, activeSheet: number): Promise<Workbook> {
  const { sheets, ...rest } = await calculate(book);
  return { ...rest, activeSheet, sheets: sheets.map((sheet) => {
    const cells: [number, number, Cell][] = [];
    sheet.grid.eachFormula((at, from, { formula: _, array: __, dynamic: ___, table: ____, ...cell }) => { cells.push([at, from, cell]); });
    return cells.length ? { ...sheet, grid: sheet.grid.edited({ cells }) } : sheet;
  }) };
}

const trials = TRIALS.filter(({ name }) => !values.only || values.only.split(',').some((part) => name.includes(part)) || name.startsWith('add'));
const tried = new Map<string, number>();
async function opened(file: string, password?: string): Promise<Workbook | undefined> {
  try {
    const book = await read(new Uint8Array(readFileSync(join(LAB, 'corpus', file))), { name: file, ...(password && { password }) });
    return book.kind === 'sheets' ? applyAll(book, edit.repair(book)) : undefined;
  } catch (error) {
    if (error instanceof DocumentError) return undefined; // whether it opens is for others to check
    throw error;
  }
}

async function check(file: string, format: string, start: Workbook | undefined): Promise<boolean> {
  if (!start) return false;
  const room = roomIn(start), ways = (values.as ?? format).split(',') as WorkbookFormat[];
  if (!room || start.sheets.reduce((sum, { grid }) => sum + (grid.used ? (grid.used.bottom + 1) * (grid.used.right + 1) : 0), 0) > Number(values.cells) * 20) return false;
  let book = start;
  const done: Trial[] = [];
  for (const trial of trials) {
    const ops = trial.does(book, room);
    if (!ops.length) continue;             // it cannot be done here
    book = applyAll(book, ops);
    done.push(trial);
    tried.set(trial.name, (tried.get(trial.name) ?? 0) + 1);
  }
  if (ways.some((way) => ONLY_RESULTS.includes(way))) book = await withResultsOnly(book, room.own);
  const { book: again, warnings } = await saved(book, ways);
  let untouched: Workbook | undefined;
  for (const message of new Set(warnings)) add(heard, `${ways.join(' → ')}  ${message.replace(/\d+/g, '#').slice(0, 160)}`, file, message.slice(0, 160));
  for (const { name, looks, said: word } of done) {
    const found = [...differences(plain(book, looks(book, room, ways)), plain(again, looks(again, room, ways)))];
    if (!found.length) continue;
    // What of the file's own cells does not survive saving without any command is not up to this one.
    if (name.startsWith('insert')) {
      untouched ??= (await saved(start, ways)).book;
      if (differences(looks(start, room, ways), looks(untouched, room, ways)).next().done !== true) {
        for (const { place, expected, result } of found) add(before, `${ways.join(' → ')}  ${general(place)}`, file, `${place}: ${brief(expected)} → ${brief(result)}`);
        continue;
      }
    }
    const isElsewhere = OWN.includes(name);
    const warning = warnings.find((message) => word.test(message.replace(/\b(which|that|in|and|for)? ?this format( has only one)?\b/i, '')) || (isElsewhere && message.startsWith('Sheets that are left out')));
    for (const { place, expected, result } of found) {
      if (values.exact) console.log(`${file}\n    ${name}, ${place}${warning ? `   (warned: ${warning.slice(0, 120)})` : ''}\n    expected ${brief(expected)}\n    is       ${brief(result)}`);
      add(warning ? warned : silent, `${ways.join(' → ')}  ${name}: ${general(place)}`, file, `${place}: ${brief(expected)} → ${brief(result)}${warning ? `   (${warning.slice(0, 120)})` : ''}`);
    }
  }
  return true;
}

const NEW = createWorkbook({ sheets: [{
  name: 'First', cells: { A1: 'Name', B1: 'Count', C1: 'Twice', A2: 'pen', B2: 3, C2: '=B2*2', A3: 'ink', B3: 4.5, C3: '=B3*2', A4: 'all', B4: '=SUM(B2:B3)', D6: true },
}] });
const formats = values.formats.split(','), files = values.new ? formats.map((format) => ({ path: `new.${format}`, format, password: undefined })) : (await corpus()).filter(({ path, format, flags }) => formats.includes(format) && path.includes(wanted) && !flags.includes('corrupt'))
  .filter((_, i) => i % Number(values.every) === Number(values.from));
const end = performance.now() + Number(values.minutes) * 60_000;
let workbooks = 0, leftOut = 0, isStopped = false;
process.once('SIGTERM', () => { isStopped = true; });
for (const { path, format, password } of files) {
  await setImmediate();                    // lets a signal in
  if (isStopped || performance.now() > end) { console.log('It was stopped before the last file.'); break; }
  try {
    if (await check(path, format, values.new ? NEW : await opened(path, password))) workbooks++;
    else leftOut++;
  } catch (error) {
    const { message, stack = '' } = error as Error;
    add(failed, `${values.as ?? format}: ${message.slice(0, 120)}`, path, stack.split('\n').slice(1, 5).join(' ').slice(0, 400));
  }
}
const list = (title: string, entries: Map<string, Count>): void => {
  if (!entries.size) return;
  console.log(`\n${title}`);
  for (const [what, { count, files: where, example }] of [...entries].sort(([, a], [, b]) => b.files.size - a.files.size).slice(0, 80)) {
    console.log(`${String(where.size).padStart(6)} files, ${count} times  ${what}\n         ${example}\n         ${[...where].slice(0, Number(values.show)).join('\n         ')}`);
  }
};
console.log(`${workbooks} workbooks${leftOut ? `, ${leftOut} left out (not opened, too large, or without cells)` : ''}. In how many each was done:`);
console.log([...tried].map(([name, count]) => `${name} ${count}`).join(', '));
list('Gone or different, and nobody said so:', silent);
list('Gone or different, with a warning:', warned);
list("Different, but so it is without any command (the file's own cells):", before);
list('Failed:', failed);
list('All warnings:', heard);
