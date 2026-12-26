// One small workbook for each thing that a spreadsheet can have, in every format that Excel opens: what check.ps1 finds wrong with one of
// them is about that thing alone. With `-As xlsx` it has Excel save them, and kept.ts says what is no longer in them then.
//
//   ./dev light node --conditions=source tools/office/features.ts <directory> [--formats xlsx,xlsb,xls,ods] [--only part-of-name]
import './steady.ts';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Color } from '../../src/core/color.ts';
import type { Media } from '../../src/core/document/document.ts';
import { applyAll, type Op } from '../../src/core/document/op.ts';
import { line, picture, shape, textBox, type NewDrawing } from '../../src/core/drawing/edit/insert.ts';
import type { Drawing } from '../../src/core/drawing/model.ts';
import { fromBase64 } from '../../src/core/base64.ts';
import { fixedFonts } from '../../src/core/fonts/fixed-fonts.ts';
import { richText } from '../../src/core/text/text.ts';
import * as sheets from '../../src/sheets/index.ts';
import type {
  CellBorder, CellFormat, CellPicture, ConditionalRule, FilterColumn, NewCondition, NewPivot, NewSheet, NewTable, NewValidation, NewWorkbook, PivotShare, SheetDrawing,
  SortState, SparklineGroup, Threshold, Workbook,
} from '../../src/sheets/index.ts';
import { DYNAMIC_FILTERS, ICON_SETS, PERIODS, VALIDATION_OPERATORS } from '../../src/sheets/biff/rules.ts';
import { filterColumn, toggleFilter } from '../../src/sheets/edit/filter.ts';
import { addSubtotals } from '../../src/sheets/edit/outline.ts';
import { select } from '../../src/sheets/edit/selection.ts';
import { insertSlicers, insertTimelines } from '../../src/sheets/edit/slicers.ts';
import { sortCells } from '../../src/sheets/edit/sort.ts';
import { createTable } from '../../src/sheets/edit/tables.ts';
import { calculate } from '../../src/sheets/formula/index.ts';

type Made = Workbook | Promise<Workbook>;
const fonts = fixedFonts(), context = { fonts };
const RED: Color = { rgb: 'C00000' }, GREEN: Color = { rgb: '00B050' }, YELLOW: Color = { rgb: 'FFEB84' }, BLUE: Color = { theme: 'accent1' }, PALE: Color = { theme: 'accent2', changes: [['tintShade', 0.6]] };
const fill = (color: Color): CellFormat => ({ fill: { type: 'pattern', pattern: 'solid', color } });

// ---- the data they are about ----

const DATA: NewSheet['rows'] = [
  ['Name', 'Kind', 'Count', 'Price', 'Date', 'Done'],
  ...['Pear', 'Apple', 'Fig', 'Plum', 'Date', 'Lime', 'Kiwi', 'Nut', 'Pear', 'Melon'].map((name, i) => [
    name, ['A', 'B', 'C'][i % 3]!, (i * 7) % 11, 1.25 + ((i * 37) % 50) / 4, { date: `2026-${String(1 + (i % 12)).padStart(2, '0')}-1${i}`, format: { number: 'yyyy-mm-dd' } }, i % 2 === 0,
  ]),
];
const RANGE = 'A1:F11';
const one = (sheet: Partial<NewSheet> = {}, book: Partial<NewWorkbook> = {}): Workbook => sheets.createWorkbook({ ...book, sheets: [{ name: 'S', rows: DATA, ...sheet }, ...(book.sheets ?? [])] });
const cells = (rows: NewSheet['rows'], sheet: Partial<NewSheet> = {}, book: Partial<NewWorkbook> = {}): Workbook => one({ rows, ...sheet }, book);
const formats = (list: readonly CellFormat[]): Workbook => cells(list.map((format, i) => [{ value: 'text', format }, { value: 1234.5678 * (i % 2 ? -1 : 1), format }, { format }, null, { value: i }]));
const all = <T, R>(list: readonly T[], make: (item: T, i: number) => R): Record<string, R> => Object.fromEntries(list.map((item, i) => [String(item), make(item, i)]));
const edited = (book: Workbook, ...edits: readonly ((book: Workbook) => { readonly ops: readonly Op[] })[]): Workbook => edits.reduce((state, edit) => applyAll(state, edit(state).ops), book);
const of = <T>(prefix: string, group: Readonly<Record<string, T>>): Record<string, T> => Object.fromEntries(Object.entries(group).map(([name, value]) => [`${prefix}-${name}`, value]));

// ---- cells ----

const NUMBERS = [
  '0', '0.00', '#,##0', '#,##0.00', '0%', '0.00%', '0.00E+00', '# ?/?', '# ??/??', 'm/d/yyyy', 'd-mmm-yy', 'mmm-yy', 'h:mm AM/PM', 'h:mm:ss', 'm/d/yyyy h:mm', '#,##0_);(#,##0)',
  '#,##0.00_);[Red](#,##0.00)', 'mm:ss', '[h]:mm:ss', 'mm:ss.0', '##0.0E+0', '@', '_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)', '[$€-2] #,##0.00', '[$-409]mmmm d, yyyy;@', '[$-407]dddd, d. mmmm yyyy',
  '"a ""quote"" and; more" 0', '[Blue][>100]0.0;[Color10][<=-5]-0.00;0', '0.0,," M"', '\\-0\\ \\x', '*x0', '000-00-0000', '[=1]"one";[=2]"two";General', ';;;', '0.000000000000000', '[$-F800]dddd, mmmm dd, yyyy', '[$-F400]h:mm:ss AM/PM',
  '[DBNum1]General', 'yyyy"年"m"月"d"日"', 'General" kg"', '0.00;[Red]-0.00;"zero";"text: "@',
];
const LINES: readonly CellBorder['style'][] = ['thin', 'medium', 'dashed', 'dotted', 'thick', 'double', 'hair', 'mediumDashed', 'dashDot', 'mediumDashDot', 'dashDotDot', 'mediumDashDotDot', 'slantDashDot'];
const PATTERNS = ['solid', 'darkGray', 'mediumGray', 'lightGray', 'gray125', 'gray0625', 'darkHorizontal', 'darkVertical', 'darkDown', 'darkUp', 'darkGrid', 'darkTrellis', 'lightHorizontal', 'lightVertical', 'lightDown', 'lightUp', 'lightGrid', 'lightTrellis'];

const CELLS = (): Record<string, Made> => ({
  values: cells([['text', 1, -1.5, 1e300, 1e-300, true, false, { value: { error: '#N/A' } }], [{ value: { error: '#DIV/0!' } }, '  spaces  ', 'two\nlines', '=not a formula', '\'quoted', 'é漢字😀', '_x0041_', 'a\tb'], ['x'.repeat(32767), '', { value: '1', format: { number: '@' } }]]),
  numbers: formats(NUMBERS.map((number) => ({ number }))),
  fonts: formats([
    { font: { bold: true } }, { font: { italic: true } }, { font: { underline: 'single' } }, { font: { underline: 'double' } }, { font: { underline: 'single', accounting: true } }, { font: { underline: 'double', accounting: true } }, { font: { strike: 'single' } },
    { font: { script: 'super' } }, { font: { script: 'sub' } }, { font: { outline: true } }, { font: { shadow: true } }, { font: { size: 1 } }, { font: { size: 409 } }, { font: { size: 10.5 } }, { font: { font: { latin: 'Times New Roman' } } }, { font: { font: { latin: 'ＭＳ ゴシック' } } },
    { font: { color: RED } }, { font: { color: BLUE } }, { font: { color: PALE } }, { font: { color: { indexed: 12 } } }, { font: { font: { latin: 'A name of thirty-one characters' } } },
  ]),
  fills: formats([...PATTERNS.map((pattern): CellFormat => ({ fill: { type: 'pattern', pattern, color: RED, background: YELLOW } })), fill(BLUE), fill(PALE), fill({ indexed: 5 })]),
  gradients: formats([
    { fill: { type: 'gradient', angle: 90, stops: [{ at: 0, color: RED }, { at: 1, color: YELLOW }] } }, { fill: { type: 'gradient', angle: 45, stops: [{ at: 0, color: RED }, { at: 0.5, color: YELLOW }, { at: 1, color: RED }] } },
    { fill: { type: 'gradient', box: { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5 }, stops: [{ at: 0, color: BLUE }, { at: 1, color: GREEN }] } },
  ]),
  borders: formats([
    ...LINES.map((style): CellFormat => ({ borders: { left: { style, color: RED }, right: { style }, top: { style, color: BLUE }, bottom: { style, color: PALE } } })),
    ...LINES.slice(0, 4).map((style): CellFormat => ({ borders: { diagonal: { style, color: RED }, diagonalUp: true } })), { borders: { diagonal: { style: 'thin' }, diagonalDown: true } }, { borders: { diagonal: { style: 'double' }, diagonalDown: true, diagonalUp: true } },
  ]),
  alignment: formats([
    ...(['left', 'center', 'right', 'fill', 'justify', 'centerContinuous', 'distributed'] as const).map((horizontal): CellFormat => ({ align: { horizontal } })), ...(['top', 'center', 'justify', 'distributed'] as const).map((vertical): CellFormat => ({ align: { vertical } })),
    { align: { wrap: true } }, { align: { shrink: true } }, ...[45, 90, -45, -90, 1].map((rotation): CellFormat => ({ align: { rotation } })), { align: { rotation: 'stacked' } }, { align: { horizontal: 'left', indent: 3 } }, { align: { horizontal: 'right', indent: 15 } },
    { align: { readingOrder: 'rtl' } }, { align: { readingOrder: 'ltr' } }, { align: { horizontal: 'distributed', justifyLastLine: true } },
  ]),
  protection: formats([{ locked: false }, { formulaHidden: true }, { locked: false, formulaHidden: true }, { quotePrefix: true }]),
  styles: cells([...Object.keys(sheets.BUILT_IN_STYLES).map((style) => [{ value: style, format: { style } }, { value: 12, format: { style, font: { bold: true } } }]), [{ value: 'own', format: { style: 'My own & style' } }]], {}, {
    styles: { 'My own & style': { format: { font: { color: RED }, number: '0.0' }, custom: true, applies: ['font', 'number'] } },
  }),
  'rich-text': cells([[{ value: { blocks: [{ type: 'paragraph', props: {}, content: [{ text: 'plain ', props: {} }, { text: 'bold', props: { bold: true, color: RED } }, { text: ' big', props: { size: 20, font: { latin: 'Georgia' }, underline: 'double' } }, { text: '2', props: { script: 'super' } }, { text: ' gone', props: { strike: 'single', italic: true } }] }] } }]]),
  merged: cells([[{ value: 'wide', span: 3 }, 'x'], [{ value: 'both', span: 2, rowSpan: 3, format: { borders: { left: { style: 'thick' }, bottom: { style: 'double' } } } }], [], [], [{ value: 'end' }]]),
  names: cells([[1, 2, 3], [4, 5, 6], [{ formula: 'Total*Rate+Local' }]], {}, {
    names: [{ name: 'Total', formula: 'SUM(S!$A$1:$C$2)', comment: 'All of it' }, { name: 'Rate', formula: '0.25' }, { name: 'Local', formula: 'S!$B$1', sheet: '1' }, { name: 'Word', formula: '"text & more"' }, { name: 'Hidden_one', formula: 'S!$A$1', hidden: true }, { name: 'List', formula: '{1,2;3,4}' }, { name: 'Moving', formula: 'S!A1' }, { name: 'Many', formula: 'S!$A$1,S!$C$1:$C$2' }, { name: 'Überschuß', formula: 'S!$A$1' }],
  }),
  // Where a name stands: in a rule, in what may be typed, in another name, on another sheet
  'names-inside': cells([[1, 2, 3], [4, 5, 6], [{ formula: 'Local*2' }, { formula: 'Doubled' }, { formula: "Other!Local+'Two words'!Local" }, { formula: 'LET(x,Local,x*3)' }]], {
    conditions: [{ ranges: 'A1:C2', rule: { type: 'cell', operator: 'greaterThan', formulas: ['Local'] }, format: { font: { color: RED } } }, { ranges: 'A5:C6', rule: { type: 'formula', formulas: ['A5>Local'] }, format: { font: { color: BLUE } } }],
    validations: [{ ranges: 'E1:E3', type: 'whole', operator: 'greaterThan', formulas: ['Local'] }],
  }, {
    sheets: [{ name: 'Other', rows: [[7]] }, { name: 'Two words', rows: [[8]] }],
    names: [{ name: 'Local', formula: 'S!$B$1', sheet: '1' }, { name: 'Local', formula: 'Other!$A$1', sheet: '2' }, { name: 'Local', formula: "'Two words'!$A$1", sheet: '3' }, { name: 'Total', formula: 'SUM(S!$A$1:$C$2)' }, { name: 'Doubled', formula: 'Total*2' }],
  }),
  colors: one({ tabColor: RED }, { sheets: [{ name: 'Theme', tabColor: BLUE }, { name: 'Tint', tabColor: PALE }] }),
  'dates-early': cells([[0, 0.5, 1, 1.25, 59, 60, 61, 366, -1, -0.25].map((value) => ({ value, format: { number: 'yyyy-mm-dd hh:mm' } })), [0, 0.5, 1, 1.25, 60, -0.25].map((value) => ({ value, format: { number: '[h]:mm' } }))]),
  dates1904: cells([[{ value: 1000, format: { number: 'yyyy-mm-dd' } }, { formula: 'DATE(2020,1,1)' }]], {}, { calculation: { date1904: true } }),
});

// ---- rows, columns and sheets ----

const SHEETS = (): Record<string, Made> => ({
  sizes: one({ columns: [30, { width: 2.5 }, { width: 0.5 }, { width: 255 }, { width: 12, format: fill(YELLOW), count: 2 }], rows: [{ height: 40, cells: ['high'] }, { height: 409, cells: [1] }, { height: 3, custom: true, cells: [2] }, { format: fill(PALE), cells: [3, null, 4] }] }),
  'default-sizes': one({ defaults: { rowHeight: 24, custom: true, columnWidth: 15 } }),
  hidden: one({ columns: [null, { hidden: true, width: 10 }, null, { hidden: true, width: 8.43, count: 2 }], rows: [['a', 'b', 'c', 'd', 'e'], { hidden: true, cells: [1, 2, 3, 4, 5] }, [1, 2, 3], { hidden: true, height: 30, cells: [] }, [4]] }),
  'hidden-rest': one({ defaults: { zeroHeight: true } }),
  groups: one({ columns: [null, { level: 1 }, { level: 2 }, { level: 2 }, { level: 1 }, null], rows: [['a', 'b', 'c', 'd', 'e', 'f'], { level: 1, cells: [1] }, { level: 2, cells: [2] }, { level: 7, cells: [3] }, { level: 1, cells: [4] }, [5]] }),
  folded: one({ columns: [null, { level: 1, hidden: true, count: 2 }, { collapsed: true }], rows: [['a', 'b', 'c', 'd'], { level: 1, hidden: true, cells: [1] }, { level: 1, hidden: true, cells: [2] }, { collapsed: true, cells: [3] }] }),
  'summary-above': one({ outline: { summaryBelow: false, summaryRight: false }, rows: [['total'], { level: 1, cells: [1] }, { level: 1, cells: [2] }] }),
  subtotals: edited(one(), (book) => sortCells(book, select(0, RANGE), [{ at: 1 }], { header: true }), (book) => addSubtotals(book, select(0, RANGE), { by: 1, columns: [2, 3] })),
  states: one({}, { sheets: [{ name: 'Hidden', state: 'hidden' }, { name: 'Very', state: 'veryHidden' }, { name: "It's a 'name' too", rows: [[{ formula: 'S!C2' }]] }, { name: 'Ünïcode 漢字' }], activeSheet: 3 }),
  ...of('view', {
    'frozen-rows': one({ view: { frozenRows: 1 } }), 'frozen-columns': one({ view: { frozenColumns: 2 } }), 'frozen-both': one({ view: { frozenRows: 2, frozenColumns: 1, paneTopLeft: 'C5', active: 'D7', selection: 'D7:E8 B3' } }),
    'frozen-later': one({ view: { topLeft: 'B3', frozenRows: 4, frozenColumns: 2, paneTopLeft: 'C6' } }),
    split: one({ view: { split: { x: 150, y: 60 }, topLeft: 'A1', paneTopLeft: 'C4' } }), 'split-across': one({ view: { split: { y: 60 }, paneTopLeft: 'A4' } }),
    plain: one({ view: { gridLines: false, headings: false, zeros: false } }), formulas: one({ view: { formulas: true } }), 'right-to-left': one({ view: { rtl: true } }), zoom: one({ view: { zoom: 1.75 } }), small: one({ view: { zoom: 0.1 } }),
    'page-layout': one({ view: { mode: 'pageLayout' } }), 'page-breaks': one({ view: { mode: 'pageBreaks' } }), 'grid-color': one({ view: { gridColor: 10 } }), selection: one({ view: { active: 'C5', selection: 'B2:C9 E5', topLeft: 'A2' } }),
    'several-sheets': one({ view: { selected: true } }, { sheets: [{ name: 'T', view: { selected: true } }, { name: 'U' }], activeSheet: 1 }),
  }),
  ...of('protected', {
    sheet: one({ protection: { allowed: [] } }), 'sheet-some': one({ protection: { allowed: ['formatCells', 'sort', 'autoFilter', 'insertRows', 'selectLockedCells', 'selectUnlockedCells', 'pivotTables', 'objects'] } }),
    ranges: one({ protection: { allowed: ['selectLockedCells', 'selectUnlockedCells'] }, protectedRanges: [{ name: 'Open', ranges: 'A2:B4 D5' }] }), book: one({}, { protection: { structure: true } }),
  }),
  'ignored-errors': one({ ignoredErrors: [{ ranges: 'A1:A5', kinds: ['numberStoredAsText'] }, { ranges: 'C2:D9 F1', kinds: ['formula', 'evalError'] }] }),
  properties: one({}, { properties: { title: 'A title', author: 'A', subject: 'S', keywords: 'k1, k2', description: 'Two\nlines', category: 'C' } }),
  calculation: one({}, { calculation: { mode: 'manual', iterate: true, maxIterations: 50, maxChange: 0.01, precisionAsDisplayed: true } }),
});

const PAGES = (): Record<string, Made> => of('page', {
  setup: one({ page: { paper: 'A4', landscape: true, scale: 0.8, margins: { left: 36, right: 40, top: 60, bottom: 50, header: 20, footer: 24 }, gridLines: true, headings: true, centerHorizontally: true, centerVertically: true, order: 'overThenDown', blackAndWhite: true, draft: true, firstPage: 5, comments: 'atEnd', errors: 'dash', copies: 3 } }),
  fit: one({ page: { fitWidth: 1, fitHeight: 0 } }), 'fit-both': one({ page: { fitWidth: 2, fitHeight: 3 } }),
  headers: one({ page: { header: '&L&"Arial,Bold"&14Left && more&C&D &T&R&F &A', footer: '&LPage &P of &N&C&K00B050green&R&Z' } }),
  'headers-many': one({ page: { headerFooter: { oddHeader: '&Codd', evenHeader: '&Ceven', firstHeader: '&Cfirst', oddFooter: '&C1', evenFooter: '&C2', firstFooter: '&C3', differentFirst: true, differentOddEven: true, alignWithMargins: false, scaleWithDocument: false } } }),
  area: one({ printArea: 'A1:D8', printTitles: 'A:B,1:2' }), 'areas-many': one({ printArea: 'A1:B4 D5:E9' }), breaks: one({ page: { rowBreaks: [3, 7], columnBreaks: [2] } }),
  'header-picture': one({ page: { headerFooter: { oddHeader: '&L&G&Cx', pictures: { LH: { media: 'dot', width: 40, height: 30 } } } } }, { media: { dot: PICTURE } }),
});

// ---- rules ----

const RULES: Readonly<Record<string, ConditionalRule>> = {
  ...Object.fromEntries(VALIDATION_OPERATORS.map((operator) => [operator, { type: 'cell', operator, formulas: operator.endsWith('etween') ? ['2', '$C$5+1'] : ['4'] } as const])),
  'equal-text': { type: 'cell', operator: 'equal', formulas: ['"Pear"'] }, formula: { type: 'formula', formulas: ['$C1>AVERAGE($C$2:$C$11)'] },
  ...Object.fromEntries((['contains', 'notContains', 'beginsWith', 'endsWith'] as const).map((operator) => [`text-${operator}`, { type: 'text', operator, text: 'e"a' } as const])),
  ...Object.fromEntries([...Object.values(PERIODS), 'nextYear'].slice(0, 10).map((period) => [`date-${period}`, { type: 'date', period } as const])),
  ...Object.fromEntries((['blanks', 'noBlanks', 'errors', 'noErrors', 'duplicates', 'unique'] as const).map((type) => [type, { type } as const])),
  'top-3': { type: 'top', rank: 3 }, 'top-20-percent': { type: 'top', rank: 20, percent: true }, 'bottom-2': { type: 'top', rank: 2, bottom: true }, 'bottom-percent': { type: 'top', rank: 10, bottom: true, percent: true },
  'above-average': { type: 'average' }, 'below-average': { type: 'average', below: true }, 'average-or-equal': { type: 'average', orEqual: true }, 'average-deviations': { type: 'average', deviations: 2 }, 'average-below-deviations': { type: 'average', below: true, deviations: 1 },
};
const at = (type: Threshold['type'], value?: string, exclusive?: boolean): Threshold => ({ type, ...(value !== undefined && { value }), ...(exclusive && { exclusive }) });
const LOOKS: Readonly<Record<string, ConditionalRule>> = {
  'scale-2': { type: 'scale', stops: [{ at: at('min'), color: RED }, { at: at('max'), color: GREEN }] },
  'scale-3': { type: 'scale', stops: [{ at: at('number', '1'), color: RED }, { at: at('percentile', '50'), color: YELLOW }, { at: at('percent', '90'), color: BLUE }] },
  'scale-formula': { type: 'scale', stops: [{ at: at('formula', '$C$2'), color: RED }, { at: at('formula', 'MAX($C$2:$C$11)'), color: GREEN }] },
  bar: { type: 'bar', min: at('min'), max: at('max'), color: BLUE, gradient: true },
  'bar-solid': { type: 'bar', min: at('autoMin'), max: at('autoMax'), color: RED, gradient: false, border: { rgb: '000000' }, negative: { fill: GREEN, border: YELLOW }, axis: { position: 'middle', color: BLUE }, direction: 'rightToLeft' },
  'bar-number': { type: 'bar', min: at('number', '0'), max: at('percentile', '90'), color: GREEN, showValue: false, minLength: 10, maxLength: 80, gradient: true },
  'bar-no-axis': { type: 'bar', min: at('formula', '$C$2'), max: at('percent', '100'), color: GREEN, gradient: false, axis: { position: 'none' }, direction: 'leftToRight' },
  ...Object.fromEntries([...ICON_SETS, '3Stars', '3Triangles', '5Boxes'].map((set) => {
    const count = Number(set[0]);
    return [`icons-${set}`, { type: 'icons', set, thresholds: Array.from({ length: count }, (_, i) => at('percent', String(Math.round((i * 100) / count)))) } as const];
  })),
  'icons-reverse': { type: 'icons', set: '3Arrows', reverse: true, showValue: false, thresholds: [at('percent', '0'), at('number', '3'), at('number', '7', true)] },
  'icons-custom': { type: 'icons', set: '3Arrows', thresholds: [at('percent', '0'), at('percent', '33'), at('percent', '67')], custom: [{ set: '3Flags', icon: 0 }, { set: 'NoIcons', icon: 0 }, { set: '5Boxes', icon: 4 }] },
};
const MARKED: CellFormat = { font: { bold: true, color: RED }, fill: { type: 'pattern', pattern: 'solid', background: YELLOW, color: YELLOW }, borders: { top: { style: 'thin', color: BLUE } }, number: '0.0' };
const conditions = (rule: ConditionalRule, rest: Partial<NewCondition> = {}): Workbook => one({ conditions: [{ ranges: rule.type === 'text' || rule.type === 'date' ? 'A2:A11 E2:E11' : 'C2:D11', rule, ...(!['scale', 'bar', 'icons'].includes(rule.type) && { format: MARKED }), ...rest }] });
const CONDITIONS = (): Record<string, Made> => of('condition', {
  ...Object.fromEntries(Object.entries({ ...RULES, ...LOOKS }).map(([name, rule]) => [name, conditions(rule)])),
  several: one({ conditions: [{ ranges: 'C2:C11', rule: RULES['above-average']!, format: MARKED, stop: true }, { ranges: 'C2:C11 F2:F5', rule: RULES['formula']!, format: fill(GREEN) }, { ranges: 'A1:F11', rule: LOOKS['scale-3']! }, { ranges: 'C2:C11', rule: LOOKS['icons-3Arrows']! }, { ranges: 'C2:C11', rule: LOOKS['bar-solid']! }] }),
  'other-sheet': one({ conditions: [{ ranges: 'C2:C11', rule: { type: 'formula', formulas: ['C2>Other!$A$1'] }, format: MARKED }, { ranges: 'D2:D11', rule: { type: 'cell', operator: 'greaterThan', formulas: ['Other!$A$1'] }, format: fill(BLUE) }] }, { sheets: [{ name: 'Other', rows: [[5]] }] }),
  relative: one({ conditions: [{ ranges: 'C2:F11', rule: { type: 'formula', formulas: ['B1=C2'] }, format: MARKED }, { ranges: 'F5:F6', rule: { type: 'cell', operator: 'lessThan', formulas: ['A1'] }, format: fill(RED) }] }),
});

const CHECKS: Readonly<Record<string, NewValidation>> = {
  ...Object.fromEntries((['whole', 'decimal', 'date', 'time', 'textLength'] as const).flatMap((type) => VALIDATION_OPERATORS.map((operator): [string, NewValidation] => [`${type}-${operator}`, { ranges: 'H2:H5', type, operator, formulas: operator.endsWith('etween') ? ['1', '10'] : ['3'] }]))),
  list: { ranges: 'H2:H5', list: ['Yes', 'No', 'May"be', 'é'] }, 'list-cells': { ranges: 'H2:H5', list: 'A2:A11' }, 'list-hidden': { ranges: 'H2:H5', list: ['a', 'b'], dropdown: false }, 'list-long': { ranges: 'H2:H5', list: ['x'.repeat(200), 'y'.repeat(50)] }, 'list-other-sheet': { ranges: 'H2:H5', list: 'Other!A1:A3' },
  custom: { ranges: 'H2:I9 K3', type: 'custom', formulas: ['AND(ISNUMBER(H2),H2>$C$2)'] },
  message: { ranges: 'H2:H5', type: 'any', prompt: { title: 'A title', message: 'Say something\nwith two lines' } }, warning: { ranges: 'H2', type: 'whole', formulas: ['1', '5'], allowBlank: false, error: { style: 'warning', title: 'Wrong', message: 'Not "good"' } },
  information: { ranges: 'H:H', type: 'decimal', operator: 'greaterThan', formulas: ['0'], error: { style: 'information', message: 'x'.repeat(225), title: 'y'.repeat(32) }, prompt: { title: 'z'.repeat(32), message: 'w'.repeat(255) } }, silent: { ranges: 'H2', type: 'whole', formulas: ['1', '5'], error: { show: false } },
  ime: { ranges: 'H2', type: 'any', ime: 'hiragana' },
};
const VALIDATIONS = (): Record<string, Made> => of('validation', {
  ...Object.fromEntries(Object.entries(CHECKS).map(([name, validation]) => [name, one({ validations: [validation] }, name.includes('other') ? { sheets: [{ name: 'Other', rows: [['a'], ['b'], ['c']] }] } : {})])),
});

const CRITERIA: Readonly<Record<string, readonly [column: number, FilterColumn]>> = {
  values: [0, { type: 'values', values: ['Pear', 'Fig'] }], many: [0, { type: 'values', values: ['Pear', 'Fig', 'Lime', '12.5', 'Žluť ананас', 'x'.repeat(100), '*?~'], blanks: true }], blanks: [0, { type: 'values', values: [], blanks: true }], dates: [4, { type: 'values', values: [], dates: [{ group: 'month', year: 2026, month: 3 }, { group: 'day', year: 2026, month: 5, day: 14 }] }],
  custom: [2, { type: 'custom', and: true, conditions: [{ operator: 'greaterThan', value: '2' }, { operator: 'lessThanOrEqual', value: '8' }] }], wildcards: [0, { type: 'custom', conditions: [{ operator: 'equal', value: 'P*' }, { operator: 'notEqual', value: '*i*' }] }], one: [2, { type: 'custom', conditions: [{ operator: 'notEqual', value: '7' }] }],
  top: [2, { type: 'top', count: 3 }], 'bottom-percent': [2, { type: 'top', count: 30, percent: true, bottom: true }], average: [2, { type: 'dynamic', kind: 'aboveAverage' }],
  color: [2, { type: 'color', cellColor: true, format: fill(YELLOW) }], 'font-color': [2, { type: 'color', cellColor: false, format: { font: { color: RED } } }], icon: [2, { type: 'icon', set: '3Arrows', icon: 2 }], 'hidden-button': [1, { type: 'none', hiddenButton: true }],
  ...Object.fromEntries(Object.values(DYNAMIC_FILTERS).slice(2).map((kind) => [`date-${kind}`, [4, { type: 'dynamic', kind }] as const])),
};
const COLORED: Partial<NewSheet> = { rows: [...DATA].map((row, i) => (Array.isArray(row) && i ? row.map((value, c) => (c === 2 ? { value: value as number, format: i % 3 ? {} : { ...fill(YELLOW), font: { color: RED } } } : value)) : row)), conditions: [{ ranges: 'C2:C11', rule: LOOKS['icons-3Arrows']! }] };
const TABLE = (more: Partial<NewTable> = {}): Partial<NewSheet> => ({ rows: [{ table: 'Fruit', columns: ['Name', 'Count', 'Price'], rows: [['Pear', 1, 2.5], ['Fig', 2, 3], ['Lime', 3, 0.25]], ...more }] });
const FILTERS = (): Record<string, Made> => ({
  filter: edited(one(), (book) => toggleFilter(book, select(0, 'A1'), context)),
  ...of('filter', Object.fromEntries(Object.entries(CRITERIA).map(([name, [column, criteria]]) => [name, edited(one(COLORED), (book) => toggleFilter(book, select(0, 'A1'), context), (book) => filterColumn(book, select(0, 'A1'), column, criteria, context))]))),
  'filter-two': edited(one(), (book) => toggleFilter(book, select(0, 'A1'), context), (book) => filterColumn(book, select(0, 'A1'), 1, { type: 'values', values: ['A', 'B'] }, context), (book) => filterColumn(book, select(0, 'A1'), 2, CRITERIA['custom']![1], context)),
  ...of('sort', all<string, Workbook>(['one', 'two-columns', 'by-column', 'custom', 'color', 'icon'], (name): Workbook => {
    const sorts: Readonly<Record<string, SortState>> = {
      'one': { range: 'A2:F11', keys: [{ range: 'C2:C11', descending: true }] }, 'two-columns': { range: 'A2:F11', caseSensitive: true, keys: [{ range: 'B2:B11' }, { range: 'C2:C11', descending: true }] },
      'by-column': { range: 'A1:F11', byColumn: true, keys: [{ range: 'A1:F1' }] }, 'custom': { range: 'A2:F11', keys: [{ range: 'B2:B11', custom: 'C,B,A' }] },
      'color': { range: 'A2:F11', keys: [{ range: 'C2:C11', by: 'cellColor', format: fill(YELLOW) }, { range: 'C2:C11', by: 'fontColor', format: { font: { color: RED } } }] }, 'icon': { range: 'A2:F11', keys: [{ range: 'C2:C11', by: 'icon', icon: { set: '3Arrows', id: 1 } }] },
    };
    return one({ ...COLORED, sort: sorts[name]! });
  })),
  'sort-by-column-in-filter': edited(one({ filter: { range: RANGE } }), (book) => sortCells(book, select(0, 'A1:F11'), [{ at: 1 }], { ...context, byColumn: true })),
  'sort-in-filter': one({ filter: { range: RANGE, sort: { range: 'A2:F11', keys: [{ range: 'C2:C11' }] } } }),
  ...of('table', {
    plain: one(TABLE()), totals: one(TABLE({ columns: [{ name: 'Name', total: { label: 'All' } }, { name: 'Count', total: 'sum' }, { name: 'Price', total: 'average' }, { name: 'Sum', formula: '[@Count]*[@Price]', total: { formula: 'SUM(Fruit[Sum])*2' } }] })),
    'every-total': one(TABLE({ columns: (['sum', 'average', 'count', 'countNums', 'max', 'min', 'stdDev', 'var'] as const).map((total) => ({ name: `T ${total}`, total })) as NewTable['columns'], rows: [[1, 2, 3, 4, 5, 6, 7, 8], [2, 3, 4, 5, 6, 7, 8, 9]] })),
    'no-style': one(TABLE({ style: '' })), 'style-parts': one(TABLE({ style: { name: 'TableStyleDark3', firstColumn: true, lastColumn: true, rowStripes: false, columnStripes: true } })), 'no-filter': one(TABLE({ filter: false })),
    'strange-names': one(TABLE({ columns: ["A 'b' [c] #1", 'Two\nlines', { name: 'Ünï @', formula: "Fruit[[#This Row],['#A]]" }].slice(0, 2), rows: [[1, 2]] })), filtered: edited(one(TABLE()), (book) => filterColumn(book, select(0, 'A2'), 1, { type: 'values', values: ['2'] }, context)),
    'no-header': one({ rows: [[1, 2], [3, 4]], tables: [{ id: '1', name: 'Bare', range: 'A1:B2', header: false, columns: [{ name: 'Column1' }, { name: 'Column2' }], style: { name: 'TableStyleMedium2', rowStripes: true } }] }),
    sorted: one({ rows: [['a', 'b'], [1, 4], [2, 3]], tables: [{ id: '1', name: 'Sorted', range: 'A1:B3', columns: [{ name: 'a' }, { name: 'b' }], filter: { range: 'A1:B3' }, sort: { range: 'A2:B3', keys: [{ range: 'A2:A3' }] } }] }),
    ...of('filter', Object.fromEntries(Object.entries(CRITERIA).map(([name, [column, criteria]]) =>
      [name, edited(one(COLORED), (book) => createTable(book, select(0, 'A1'), {}, context), (book) => filterColumn(book, select(0, 'A2'), column, criteria, context))]))),
    'filter-both': edited(one(COLORED), (book) => createTable(book, select(0, 'A1'), {}, context), (book) => filterColumn(book, select(0, 'A2'), 0, CRITERIA['many']![1], context), (book) => filterColumn(book, select(0, 'A2'), 2, CRITERIA['average']![1], context)),
    'own-style': one(TABLE({ style: 'Mine' }), { tableStyles: { Mine: { table: true, parts: { wholeTable: { format: { borders: { top: { style: 'thin', color: RED }, bottom: { style: 'thin', color: RED } } } }, headerRow: { format: { font: { bold: true, color: { rgb: 'FFFFFF' } }, ...fill(BLUE) } }, firstRowStripe: { format: fill(PALE), size: 2 }, totalRow: { format: { font: { italic: true } } } } } } }),
    two: one({ rows: [['a', 'b', null, 'c', 'd'], [1, 2, null, 3, 4]], tables: [{ id: '1', name: 'First', range: 'A1:B2', columns: [{ name: 'a' }, { name: 'b' }] }, { id: '2', name: 'Second', range: 'D1:E2', columns: [{ name: 'c' }, { name: 'd' }], comment: 'Says something' }] }),
  }),
});

// ---- beside the cells ----

const PICTURE: Media = { type: 'image/png', data: fromBase64('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAIAAABxZ0isAAAAYElEQVR42g3MMREAMAjFUJQwI6IimFHylXRGBCIyo6hd8+5imOHGMcqQcY0x9lcLPDhBBQpuMMHGh8STk1Si5CaTbH4QLo4oIXHFiP1Ta7w5TTVqbjPN9gdwOFAguDCwPNhLS/HRPj0VAAAAAElFTkSuQmCC') };
const frame = (i: number, width = 80, height = 50) => ({ x: 20 + (i % 5) * 100, y: 20 + Math.floor(i / 5) * 70, width, height });
const drawings = (list: readonly (NewDrawing | Drawing)[], more: Partial<SheetDrawing> = {}): Workbook => one({
  rows: [['x']],
  drawings: list.map((drawing, i) => { const { x, y, width, height } = drawing.frame!; return { anchor: { x, y, width, height }, drawing: { ...drawing, id: String(i + 2), name: `${drawing.name ?? 'Shape'} ${i + 1}`, frame: { ...drawing.frame!, x: 0, y: 0 } } as Drawing, ...more }; }),
}, { media: { dot: PICTURE } });
const box = (geometry: string, i = 0, more: Parameters<typeof shape>[2] = {}): NewDrawing => shape(geometry, frame(i), more);
const POINTS = { from: { cell: 'B3', dx: 5, dy: 4 }, to: { cell: 'D9', dx: 10, dy: 6 } }, line4: SparklineGroup['lines'] = [{ source: 'S!C2:D2', cell: 'H2' }, { source: 'S!C3:D3', cell: 'H3' }];
const control = (type: string, attributes: string): SheetDrawing => ({ anchor: POINTS, drawing: { type: 'shape', id: '5', name: `${type} 1`, geometry: { preset: 'rect' }, frame: { x: 0, y: 0, width: 100, height: 20 }, text: richText('Press') }, control: `<x14:formControlPr xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" objectType="${type}" ${attributes}/>` });
const BESIDE = (): Record<string, Made> => ({
  ...of('link', {
    web: cells([[{ value: 'a', link: 'https://example.com/a?b=c&d=é#part' }, { value: 'b', link: { url: 'https://example.com/', tooltip: 'Go "there"' } }], [{ value: 'c', link: '#S!A1' }, { value: 'd', link: { url: 'mailto:a@example.com?subject=Hello%20you' } }, { value: 'e', link: { url: 'other.xlsx', anchor: 'Sheet1!B2' } }, { value: 'f', link: { url: '../up/one file.txt' } }]]),
    range: one({ links: [{ range: 'A2:B5', link: { url: 'https://example.com/' }, text: 'shown' }] }), name: one({ links: [{ range: 'A1', link: { anchor: 'Place' } }] }, { names: { Place: 'S!C3' } }), long: one({ links: [{ range: 'A1', link: { url: `https://example.com/${'long/'.repeat(200)}` } }] }),
  }),
  ...of('comment', {
    note: cells([['x', { value: 'y', note: 'A note\nof two lines' }], [{ note: { blocks: [{ type: 'paragraph', props: {}, content: [{ text: 'Bold: ', props: { bold: true } }, { text: 'and red', props: { color: RED, size: 14 } }] }] } }]]),
    seen: one({ comments: [{ id: '1', cell: 'B2', author: 'Somebody', text: richText('Always there'), visible: true, box: { from: { cell: 'D2', dx: 4, dy: 3 }, to: { cell: 'F6', dx: 0, dy: 0 } } }] }),
    thread: one({ comments: ['First', 'An answer', 'Another'].map((text, i) => ({ id: `{0000000${i}-0000-4000-8000-000000000000}`, cell: i === 2 ? 'C3' : 'B2', author: i ? 'Bea' : 'Al', date: `2026-02-0${i + 1}T10:00:00.00`, threaded: true, ...(i === 1 && { parent: '{00000000-0000-4000-8000-000000000000}' }), ...(i === 0 && { resolved: true }), text: richText(text) })) }),
    empty: cells([[{ value: 1, note: '' }]]), many: cells(Array.from({ length: 40 }, (_, i) => [{ value: i, note: `Note ${i}` }, { note: 'x'.repeat(i * 100) }])),
  }),
  ...of('drawing', {
    shapes: drawings(['rect', 'roundRect', 'ellipse', 'triangle', 'star5', 'rightArrow', 'wedgeRectCallout', 'cloud', 'heart', 'flowChartDecision', 'smileyFace', 'cube', 'bracePair', 'chevron', 'donut', 'gear6', 'mathPlus', 'wave', 'ribbon2', 'actionButtonHome'].map((name, i) => box(name, i))),
    text: drawings([box('rect', 0, { text: 'Two\nlines' }), textBox(frame(1), 'A box of text'), shape('ellipse', frame(2), { text: 'x', body: { direction: 'rotated90', anchor: 'top', insetLeft: 0 } })]),
    looks: drawings([
      box('rect', 0, { fill: { type: 'none' } }), box('rect', 1, { fill: { type: 'gradient', angle: 45, stops: [{ at: 0, color: RED }, { at: 1, color: YELLOW }] } }), box('rect', 2, { fill: { type: 'pattern', preset: 'pct50', foreground: RED, background: YELLOW } }), box('rect', 3, { fill: { type: 'image', media: 'dot' } }),
      box('rect', 4, { line: { width: 6, dash: 'dash', fill: { type: 'solid', color: GREEN }, compound: 'double' } }), box('rect', 5, { line: { fill: { type: 'none' } } }), box('rect', 6, { fill: { type: 'solid', color: { rgb: 'FF0000', changes: [['alpha', 0.5]] } } }),
      box('rect', 7, { effects: { outerShadow: { color: { rgb: '000000' }, blur: 4, distance: 3, direction: 45 } } }), box('rect', 8, { effects: { glow: { radius: 8, color: BLUE } } }), { ...box('rect', 9), frame: { ...frame(9), rotation: 30, flipH: true } },
    ]),
    lines: drawings([line([20, 20], [120, 80]), line([140, 80], [240, 20], { preset: 'straightConnector1', arrow: 'both' }), line([260, 20], [360, 80], { preset: 'bentConnector3', arrow: 'end' }), line([380, 20], [480, 80], { preset: 'curvedConnector3' })]),
    freeform: drawings([shape({ custom: { paths: [{ width: 100, height: 100, commands: [['moveTo', 0, 0], ['lineTo', 100, 0], ['cubicTo', 100, 50, 50, 100, 0, 100], ['close']] }] } }, frame(0))]),
    picture: drawings([picture('dot', frame(0)), picture('dot', { ...frame(1), rotation: 90 }, { description: 'What is to be seen' }), picture('dot', frame(2), { image: { type: 'image', media: 'dot', crop: { left: 0.25, right: 0.1, top: 0, bottom: 0.5 } } })]),
    group: drawings([{ type: 'group', name: 'Group', frame: { x: 20, y: 20, width: 200, height: 100 }, inner: { x: 0, y: 0, width: 200, height: 100 }, children: [{ ...shape('rect', { x: 0, y: 0, width: 80, height: 40 }), id: '10' }, { ...picture('dot', { x: 100, y: 50, width: 60, height: 40 }), id: '11' }, { type: 'group', id: '12', frame: { x: 0, y: 60, width: 50, height: 40 }, inner: { x: 0, y: 0, width: 50, height: 40 }, children: [{ ...shape('ellipse', { x: 0, y: 0, width: 50, height: 40 }), id: '13' }] }] } as NewDrawing]),
    anchors: one({ drawings: (['twoCell', 'oneCell', 'absolute'] as const).map((move, i) => ({ anchor: i === 1 ? { from: POINTS.from, width: 90, height: 40 } : POINTS, move, drawing: { ...shape('rect', { x: 0, y: 0, width: 90, height: 40 }), id: String(i + 2), name: move } as Drawing, printed: i !== 2 })) }),
    link: drawings([box('rect', 0, { link: { url: 'https://example.com/', tooltip: 'There' } }), picture('dot', frame(1), { link: { anchor: 'S!B2' } })]), hidden: drawings([box('rect', 0, { hidden: true }), box('rect', 1, { title: 'T', description: 'D' })]),
    'cell-text': one({ drawings: [{ anchor: POINTS, drawing: { ...shape('rect', { x: 0, y: 0, width: 90, height: 40 }, { text: 'Pear' }), id: '2', name: 'Linked', formula: '$A$2' } as Drawing }] }),
  }),
  background: one({ background: 'dot' }, { media: { dot: PICTURE } }), 'cell-picture': cells([[{ value: { error: '#VALUE!' }, picture: { media: 'dot', text: 'A dot' } satisfies CellPicture }]], {}, { media: { dot: PICTURE } }), checkbox: cells([[{ value: true, format: { checkbox: true } }, { value: false, format: { checkbox: true } }]]),
  ...of('control', {
    button: one({ drawings: [control('Button', '')] }), box: one({ drawings: [control('CheckBox', 'checked="Checked" fmlaLink="$H$1" lockText="1"')] }), option: one({ drawings: [control('Radio', 'firstButton="1" fmlaLink="$H$2"')] }), list: one({ drawings: [control('List', 'fmlaLink="$H$3" fmlaRange="$A$2:$A$11" val="0" sel="2"')] }),
    drop: one({ drawings: [control('Drop', 'dropStyle="combo" dx="16" fmlaLink="$H$3" fmlaRange="$A$2:$A$11" val="0" sel="2"')] }), scroll: one({ drawings: [control('Scroll', 'dx="16" fmlaLink="$H$4" max="100" page="10" val="20"')] }), spin: one({ drawings: [control('Spin', 'dx="16" fmlaLink="$H$5" max="30" page="10" val="3"')] }),
    label: one({ drawings: [control('Label', 'lockText="1"')] }), group: one({ drawings: [control('GBox', 'noThreeD="1"')] }),
  }),
  ...of('sparkline', {
    line: one({ sparklines: [{ type: 'line', lines: line4, show: ['markers', 'high', 'low', 'first', 'last', 'negative', 'axis'], weight: 1.5, colors: { series: BLUE, negative: RED, axis: { rgb: '000000' }, markers: GREEN, first: YELLOW, last: YELLOW, high: RED, low: GREEN } }] }),
    column: one({ sparklines: [{ type: 'column', lines: line4, min: 0, max: 20, empty: 'zero', colors: { series: BLUE } }] }), 'win-loss': one({ sparklines: [{ type: 'winLoss', lines: line4, min: 'group', max: 'group', rtl: true, colors: { series: BLUE } }] }), dates: one({ sparklines: [{ type: 'line', lines: [{ source: 'S!C2:C11', cell: 'H2' }], dates: 'S!E2:E11', empty: 'span', show: ['hidden'], colors: { series: RED } }] }),
  }),
  charts: one({ charts: [{ kind: 'column', data: 'A1:A11 C1:D11', at: 'H1:N12', title: 'Fruit' }, { kind: 'pie', data: 'A1:A11 C1:C11', at: 'H14:N26' }] }),
});

// ---- pivot tables ----

const FRUIT: NewPivot = { source: 'S!A1:F11', rows: ['Name'], columns: ['Kind'], values: ['Count'] };
const pivot = (wanted: Partial<NewPivot>, ...edits: Parameters<typeof edited> extends [unknown, ...infer Rest] ? Rest : never): Promise<Workbook> => calculate(edited(one({}, { sheets: [{ name: 'P', pivots: [{ ...FRUIT, ...wanted, at: 'A5' }] }] }), ...edits));
const SHARES: readonly PivotShare['as'][] = ['percentOfRow', 'percentOfCol', 'percentOfTotal', 'index', 'percentOfParentRow', 'percentOfParentCol'];
const PIVOTS = (): Record<string, Made> => of('pivot', {
  plain: pivot({}), 'rows-only': pivot({ columns: [] }), 'two-rows': pivot({ rows: ['Kind', 'Name'], columns: [] }), 'two-values': pivot({ values: ['Count', { field: 'Price', function: 'average', name: 'Mean price', number: '0.00' }] }), 'values-in-rows': pivot({ rows: ['Kind', { values: true }], columns: [], values: ['Count', 'Price'] }),
  'no-values': pivot({ values: [], columns: [] }), pages: pivot({ rows: ['Name'], columns: [], pages: ['Kind', { field: 'Done', selected: true }] }), 'page-hidden': pivot({ columns: [], pages: [{ field: 'Kind', hidden: ['A'] }] }),
  functions: pivot({ columns: [], rows: ['Kind'], values: (['sum', 'count', 'average', 'max', 'min', 'product', 'countNums', 'stdDev', 'stdDevp', 'var', 'varp'] as const).map((name) => ({ field: 'Price', function: name, name: `By ${name}` })) }),
  shares: pivot({ rows: ['Kind', 'Name'], columns: ['Done'], values: SHARES.map((as) => ({ field: 'Count', showAs: as, name: as })) }), 'shares-of': pivot({ rows: ['Name'], columns: [], values: [{ field: 'Count', name: 'run', showAs: { as: 'runTotal', field: 'Name' } }, { field: 'Count', name: 'diff', showAs: { as: 'difference', field: 'Name', item: { step: -1 } } }, { field: 'Count', name: 'rank', showAs: { as: 'rankAscending', field: 'Name' } }, { field: 'Count', name: 'to one', showAs: { as: 'percent', field: 'Name', item: 'Pear' } }] }),
  hidden: pivot({ rows: [{ field: 'Name', hidden: ['Pear', 'Fig'] }] }), sorted: pivot({ rows: [{ field: 'Name', sort: 'descending' }] }), 'sorted-by-value': pivot({ rows: [{ field: 'Name', sort: 'descending', sortBy: 0 }], columns: [] }), collapsed: pivot({ rows: [{ field: 'Kind', collapsed: ['A'] }, 'Name'], columns: [] }),
  'filter-label': pivot({ rows: [{ field: 'Name', filters: [{ type: 'captionContains', values: ['e'] }] }] }), 'filter-value': pivot({ rows: [{ field: 'Name', filters: [{ type: 'valueGreaterThan', values: [3], data: 0 }] }], columns: [] }), 'filter-top': pivot({ rows: [{ field: 'Name', filters: [{ type: 'count', values: [3], data: 0 }] }], columns: [] }),
  outline: pivot({ rows: [{ field: 'Kind', layout: 'outline' }, 'Name'], columns: [] }), tabular: pivot({ rows: [{ field: 'Kind', layout: 'tabular', repeat: true, blankLine: true }, { field: 'Name', layout: 'tabular' }], columns: [] }), subtotals: pivot({ rows: [{ field: 'Kind', subtotals: ['sum', 'average'], totalsBelow: true }, 'Name'], columns: [] }), 'no-subtotals': pivot({ rows: [{ field: 'Kind', subtotals: [] }, 'Name'], columns: [] }),
  captions: pivot({ rows: [{ field: 'Name', caption: 'Fruit', captions: [['Pear', 'A pear']] }], options: { rowCaption: 'Rows', columnCaption: 'Columns', totalCaption: 'All', empty: '-', dataCaption: 'Data' } }), 'no-totals': pivot({ options: { totalRow: false, totalColumn: false } }), classic: pivot({ options: { classic: true, merged: true, indent: 3, headers: false } }), style: pivot({ style: { name: 'PivotStyleDark5', rowStripes: true, columnStripes: true, rowHeaders: true } }),
  'group-dates': pivot({ rows: [{ field: 'Date', group: ['years', 'months'] }], columns: [] }), 'group-numbers': pivot({ rows: [{ field: 'Count', group: { start: 0, end: 10, step: 5 } }], columns: [], values: ['Price'] }), calculated: pivot({ columns: [], formulas: { Worth: 'Count*Price' }, values: ['Count', 'Worth'] }),
  slicer: pivot({}, (book) => insertSlicers(book, select(1, 'A6'), ['Kind'], context)), timeline: pivot({}, (book) => insertTimelines(book, select(1, 'A6'), ['Date'], context)),
});
const SLICERS = (): Record<string, Made> => ({ 'table-slicer': edited(one(TABLE()), (book) => insertSlicers(book, select(0, 'A2'), ['Name', 'Count'], context)) });

// ---- formulas ----

// Everything that the labels of a chart can show, in each combination.
const SHOWN = ['showValue', 'showCategory', 'showPercent', 'showSeries', 'showLegendKey'] as const;
const LABELS = (): Record<string, Made> => Object.fromEntries((['pie', 'column', 'area', 'scatter'] as const).flatMap((kind) =>
  Array.from({ length: 2 ** SHOWN.length - 1 }, (_, i) => i + 1).map((bits): [string, Made] => {
    const all = SHOWN.filter((_, i) => bits >> i & 1), labels = Object.fromEntries(SHOWN.map((name) => [name, all.includes(name)]));
    const { sheets: [sheet], ...rest } = one({ charts: [{ kind, data: 'C1:D11', at: 'H1:N12' }] }) as Workbook;
    const drawings = sheet!.drawings!.map((placed) => (placed.drawing.type !== 'chart' ? placed
      : { ...placed, drawing: { ...placed.drawing, chart: { ...placed.drawing.chart, series: placed.drawing.chart.series.map((series) => ({ ...series, labels })) } } }));
    return [`labels-${kind}-${all.map((name) => name.slice(4)).join('-')}`, { ...rest, sheets: [{ ...sheet!, drawings }] }];
  })));

const FORMULAS = (): Record<string, Made> => of('formula', {
  plain: calculate(cells([[1, 2, 3], [{ formula: 'SUM(A1:C1)' }, { formula: 'A1&" "&B1' }, { formula: 'A1=B1' }, { formula: '1/0' }, { formula: 'IF(A1>0,"","x")' }], [{ formula: 'T!A1*2' }, { formula: "SUM(S:T!A1)" }, { formula: 'A:A B1:B9' }, { formula: '-A1^2%' }]], {}, { sheets: [{ name: 'T', rows: [[7]] }] })),
  array: calculate(cells([[1, 2, 3], [4, 5, 6], [{ formula: 'A1:C1*A2:C2', array: 'A3:C3' }], [{ formula: 'SUM(A1:C1*A2:C2)', array: 'A4' }], [{ formula: 'TRANSPOSE(A1:C2)', array: 'A5:B7' }]])),
  dynamic: calculate(cells([[3, 1, 2], [], [{ formula: 'SORT(A1:C1,1,1,TRUE)', dynamic: true, array: 'A3' }], [], [{ formula: 'SEQUENCE(3,2)', dynamic: true, array: 'A5' }], [], [], [], [{ formula: 'SUM(A5#)' }, { formula: '@A1:A3' }], [{ formula: 'LET(x,A1,x*2)' }, { formula: 'LAMBDA(a,b,a+b)(1,2)' }, { formula: 'XLOOKUP(1,A1:C1,A3:C3)' }]])),
  spilled: calculate(cells([[{ formula: 'SEQUENCE(3)', dynamic: true, array: 'A1' }, { formula: 'UNIQUE({1;1;2})', dynamic: true, array: 'B1' }], ['in the way'], []])), 'data-table': calculate(cells([[2, 3], [null, { formula: 'A1*B1' }, 1, 2], [null, 5, { table: { range: 'C3:D4', rowInput: 'A1', columnInput: 'B1' } }], [null, 6]])),
  shared: calculate(cells(Array.from({ length: 30 }, (_, i) => [i, { formula: `A${i + 1}*2+$A$1` }]))), structured: calculate(one({ ...TABLE(), cells: { F1: { formula: 'SUM(Fruit[Count])' }, F2: { formula: 'SUM(Fruit[[#All],[Count]:[Price]])' }, F3: { formula: 'Fruit[[#Headers],[Name]]' }, F4: { formula: 'ROWS(Fruit)' } } })),
  waiting: cells([[1, { formula: 'A1+1' }, { formula: 'SEQUENCE(3)', dynamic: true, array: 'C1' }, { formula: 'A1:A3*2', array: 'D1:D3' }]]),
});

export const features = async (): Promise<Readonly<Record<string, Workbook>>> => {
  const made = [CELLS, SHEETS, PAGES, CONDITIONS, VALIDATIONS, FILTERS, BESIDE, PIVOTS, SLICERS, LABELS, FORMULAS].map((group) => group());
  return Object.fromEntries(await Promise.all(Object.entries(Object.assign({}, ...made) as Record<string, Made>).map(async ([name, book]) => [name, name === 'formula-waiting' ? await book : await calculate(await book)] as const)));
};

if (import.meta.main) {
  const { values, positionals: [target] } = parseArgs({ allowPositionals: true, options: { formats: { type: 'string', default: 'xlsx,xlsb,xls,ods' }, only: { type: 'string', default: '' } } });
  if (!target) throw new Error('node tools/office/features.ts <directory>');
  mkdirSync(target, { recursive: true });
  let count = 0;
  for (const [name, book] of Object.entries(await features())) if (name.includes(values.only)) for (const format of values.formats.split(',') as sheets.WorkbookFormat[]) {
    try { writeFileSync(join(target, `${name}.${format}`), await sheets.write(book, format)); count++; } catch (error) { console.log(`${name}.${format}: ${String((error as Error).stack).slice(0, 400)}`); }
  }
  console.log(`${count} files`);
}
