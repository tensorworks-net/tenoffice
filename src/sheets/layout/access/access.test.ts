import { expect, test } from 'vitest';
import { ENGLISH, nodesIn, positionOf, textIn, trailTo, type AccessNode, type AccessRole } from '../../../core/access/index.ts';
import type { Drawing } from '../../../core/drawing/model.ts';
import { richText } from '../../../core/text/text.ts';
import { chartWindowOf } from '../chart-sheet.ts';
import { ICON_SETS } from '../conditions/icons.ts';
import { windowOf, type Scroll } from '../panes.ts';
import { environment, type SheetInput, workbookOf } from '../testing.ts';
import { accessChartSheet, accessSheet, cellPath, type AccessSheetOptions } from './index.ts';

const A1: Scroll = { row: 0, column: 0 };
const read = (input: SheetInput, scroll = A1, zoom = 1, options: AccessSheetOptions = {}): AccessNode => {
  const workbook = workbookOf(input);
  return accessSheet(workbook, 0, windowOf(workbook, 0, scroll, { width: 300, height: 120, zoom }, environment), environment, options);
};
const all = (root: AccessNode, role: AccessRole): AccessNode[] => [...nodesIn(root)].filter((node) => node.role === role);
const cell = (root: AccessNode, row: number, column: number): AccessNode | undefined => {
  const node = trailTo(root, { path: cellPath(0, row, column) })?.at(-1);
  return node?.row === row && node.column === column ? node : undefined;
};
const said = (root: AccessNode, row: number, column: number): string => textIn(cell(root, row, column)!);
const round = (box: AccessNode['box']): object | undefined => box && Object.fromEntries(Object.entries(box).map(([key, value]) => [key, Math.round(value * 10) / 10]));

test('a grid has the headings of its columns, and rows with their number and cells', () => {
  const sheet = read({ cells: { A1: 'Name', B2: 5 } }), [grid] = all(sheet, 'grid'), [letters, first, second] = grid!.children!;
  expect(sheet).toMatchObject({ role: 'sheet', name: 'Sheet1', path: ['sheets', 0], description: 'Used from A1 to B2' });
  expect(letters!.children!.slice(0, 3).map(textIn)).toEqual(['A', 'B', 'C']);
  expect(first!.children!.slice(0, 2).map(({ role }) => role)).toEqual(['rowHeader', 'cell']);
  expect(second!.children!.slice(0, 4).map(textIn)).toEqual(['2', '', '5', '']);
});

test('only what is in the window is there, and each row says which it is', () => {
  const sheet = read({ cells: { A1: 'top', A30: 'below' } }, { row: 28, column: 2 }), rows = all(sheet, 'row');
  expect(rows[1]).toMatchObject({ row: 28 });
  expect(rows.length).toBeLessThan(12);
  expect(all(sheet, 'columnHeader').map(textIn)[0]).toBe('C');
  expect(all(sheet, 'grid')[0]!.rows).toBe(1_048_576);
});

test('a cell is found by its place, and its place by the cell', () => {
  const sheet = read({ cells: { B2: 'x' } }), trail = trailTo(sheet, { path: cellPath(0, 1, 1) })!;
  expect(textIn(trail.at(-1)!)).toBe('x');
  expect(positionOf(trail)).toEqual({ path: ['sheets', 0, 'grid', 1, 1] });
});

test('what stays while the rest is scrolled comes first', () => {
  const sheet = read({ cells: { A1: 'corner', D1: 'top', A20: 'left', D20: 'main' }, view: { frozenRows: 1, frozenColumns: 1 } }, { row: 19, column: 3 }), rows = all(sheet, 'row');
  expect(rows.slice(1, 3).map(({ row }) => row)).toEqual([0, 19]);
  expect(rows.slice(1, 3).map(({ children = [] }) => children.slice(1, 3).map(textIn))).toEqual([['corner', 'top'], ['left', 'main']]);
});

test('merged cells are one, which stands in the first row that can be seen', () => {
  const input: SheetInput = { cells: { B2: 'all' }, merges: ['B2:C4'] };
  expect(cell(read(input), 1, 1)).toMatchObject({ rows: 3, columns: 2 });
  expect(cell(read(input), 2, 2)).toBeUndefined();
  const scrolled = read(input, { row: 2, column: 2 });
  expect(all(scrolled, 'row')[1]).toMatchObject({ row: 2 });
  expect(said(scrolled, 1, 1)).toBe('all');
});

test('values are said as they are shown, and those without room for them all the same', () => {
  const sheet = read({ cells: { A1: { value: 0.5, format: { number: '0%' } }, A2: { value: 123456, format: { number: '0.00' } }, B1: { error: '#N/A' }, B2: true }, columns: { A: { width: 3 } } });
  expect([said(sheet, 0, 0), said(sheet, 1, 0), said(sheet, 0, 1), said(sheet, 1, 1)]).toEqual(['50%', '123456.00', '#N/A', 'TRUE']);
});

test('the lines of a cell are apart, whether it shows them or not', () => {
  const sheet = read({ cells: { A1: { value: 'one\ntwo', format: { align: { wrap: true } } }, B1: 'one\ntwo' } });
  expect([said(sheet, 0, 0), said(sheet, 0, 1)]).toEqual(['one\ntwo', 'one two']);
});

test('a formula, a note, a link, a list and a filter are told of', () => {
  const sheet = read({
    cells: { A1: 'Name', A2: { value: 3, formula: 'SUM(B1:B2)' }, A3: 'here', A4: 'choose' }, filter: { range: 'A1:A4' },
    links: [{ range: 'A3', link: { url: 'https://example.com/' } }], validations: [{ ranges: 'A4', type: 'list', formulas: ['"a,b"'] }],
    comments: [{ id: 'c', cell: 'A2', author: 'Ann', text: richText('Why?') }],
  });
  expect(cell(sheet, 0, 0)).toMatchObject({ role: 'columnHeader', description: 'Can be filtered' });
  expect(cell(sheet, 1, 0)).toMatchObject({ description: 'Formula: =SUM(B1:B2). Has a comment', refers: 'comment-c' });
  expect(cell(sheet, 2, 0)!.children).toMatchObject([{ role: 'link', url: 'https://example.com/' }]);
  expect(cell(sheet, 3, 0)).toMatchObject({ description: 'Has a list to choose from' });
  expect(all(sheet, 'comment').map((comment) => [comment.name, textIn(comment)])).toEqual([['Comment by Ann on “A2”', 'Why?']]);
});

test('the formula of a cell that hides it is not given away', () => {
  const cells = { A1: { value: 3, formula: 'B1*2', format: { formulaHidden: true } } };
  expect(cell(read({ cells }), 0, 0)!.description).toBe('Formula: =B1*2');
  expect(cell(read({ cells, protection: { allowed: [] } }), 0, 0)).toMatchObject({ locked: true });
  expect(cell(read({ cells, protection: { allowed: [] } }), 0, 0)!.description).toBeUndefined();
});

test('a column of a table is called by its heading when that is out of sight', () => {
  const tables = [{ id: '1', name: 'Table1', range: 'A1:B40', columns: [{ name: 'City' }, { name: 'People' }] }], cells = { A1: 'City', B1: 'People', A30: 'Rome', B30: 3 };
  expect(all(read({ cells, tables }), 'columnHeader').filter(({ row }) => row === 0).map(textIn)).toEqual(['City', 'People']);
  expect(all(read({ cells, tables }, { row: 28, column: 0 }), 'columnHeader').slice(0, 3).map(({ name }) => name)).toEqual(['A, City', 'B, People', undefined]);
});

test('places are those in the window, at every zoom', () => {
  const box = (zoom: number): object | undefined => round(cell(read({ cells: { B2: 'x' } }, A1, zoom), 1, 1)!.box);
  expect(box(2)).toEqual(box(1));
  expect(all(read({}, A1, 2), 'grid')[0]).toMatchObject({ turn: [2, 0, 0, 2], box: { width: 150, height: 60 } });
});

test('text is at the side of the cell where it is shown', () => {
  const sheet = read({ cells: { B1: 'ab', B2: 12 } }), [[text], [number]] = [cell(sheet, 0, 1)!.children!, cell(sheet, 1, 1)!.children!], { width } = cell(sheet, 0, 1)!.box!;
  expect(text!.box!.x).toBeLessThan(3);
  expect(number!.box!.x + number!.box!.width).toBeGreaterThan(width - 3);
  expect(number!.look).toMatchObject({ family: 'Calibri', size: 11 });
});

test('in a sheet from right to left the numbers of the rows are at the right', () => {
  const sheet = read({ cells: { A1: 'x' }, view: { rtl: true } }), [header] = all(sheet, 'rowHeader'), first = cell(sheet, 0, 0)!;
  expect(sheet.rtl).toBe(true);
  expect(first.rtl).toBe(false);
  expect(header!.box!.x).toBeCloseTo(first.box!.x + first.box!.width);
});

test('cells that are selected say so', () => {
  const sheet = read({}, A1, 1, { selection: [{ top: 0, left: 0, bottom: 1, right: 0 }] });
  expect(all(sheet, 'cell').filter(({ selected }) => selected).map(({ row, column }) => [row, column])).toEqual([[0, 0], [1, 0]]);
});

const anchor = { x: 10, y: 10, width: 80, height: 40 }, frame = { x: 0, y: 0, width: 80, height: 40 };
const shape = (text: string): Drawing => ({ type: 'shape', id: 's', frame, geometry: { preset: 'rect' }, text: richText(text) });

test('shapes over the cells are read with their text, at their place in the window', () => {
  const sheet = read({ drawings: [{ anchor, drawing: shape('Hello') }] }), [grid, over] = sheet.children!, trail = trailTo(sheet, { path: ['sheets', 0, 'drawings', 0, 'drawing'] })!;
  expect(grid!.role).toBe('grid');
  expect(textIn(trail.at(-1)!)).toBe('Hello');
  expect(round(trail.at(-1)!.box)).toEqual({ x: 10, y: 10, width: 80, height: 40 });
  expect(over).toMatchObject({ cuts: true });
  expect(over!.box!.x).toBeGreaterThan(10);
});

test('icons of conditional formats are told, and there are words for all of them', () => {
  const thresholds = ['0', '50'].map((value) => ({ type: 'percent' as const, value })), rule = { type: 'icons' as const, set: '3Signs', thresholds };
  const sheet = read({ cells: { A1: 1, A2: 9 }, conditions: [{ ranges: 'A1:A2', priority: 1, rule }] });
  expect([0, 1].map((row) => cell(sheet, row, 0)!.description)).toEqual(['Red diamond', 'Yellow triangle']);
  for (const set of ICON_SETS) {
    const names = [0, 1, 2, 3, 4, 5].map((icon) => ENGLISH.grid.icon(set, icon)).filter(Boolean);
    expect([set, names.length]).toEqual([set, Number(set[0])]);
  }
});

test('the caret in a shape leads to its paragraph', () => {
  const sheet = read({ drawings: [{ anchor, drawing: shape('Hello\nWorld') }] }), at = { path: ['sheets', 0, 'drawings', 0, 'drawing', 'text'], offset: 6 };
  expect(positionOf(trailTo(sheet, at)!)).toEqual(at);
  expect(textIn(trailTo(sheet, { ...at, offset: 8 })!.at(-1)!)).toBe('World');
});

test('a chart is told from what the cells hold now', () => {
  const chart: Drawing = { type: 'chart', id: 'c', frame, chart: { plots: [{ id: 'p', type: 'bar', axes: [] }], axes: [], series: [{ index: 0, plot: 'p', values: { formula: 'Sheet1!$A$1:$A$2', values: [7, 7] } }] } };
  const sheet = read({ cells: { A1: 1, A2: 4 }, drawings: [{ anchor, drawing: chart }] });
  expect(all(sheet, 'picture')[0]).toMatchObject({ description: expect.stringMatching(/from 1 to 4/) as string });
});

test('form controls say what they are set to', () => {
  const control = '<formControlPr xmlns="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" objectType="CheckBox" fmlaLink="$A$1"/>';
  const sheet = read({ cells: { A1: true }, drawings: [{ anchor, drawing: shape('Agree'), control }] });
  expect(all(sheet, 'checkbox')).toMatchObject([{ name: 'Agree', checked: true }]);
});

test('a slicer has buttons, of which some are pressed', () => {
  const slicer = { caption: 'City', items: { from: 'pivot' as const, list: [{ text: 'Rome', chosen: true }, { text: 'Oslo', empty: true }] } };
  const sheet = read({ drawings: [{ anchor: { ...anchor, height: 90 }, drawing: shape(''), slicer }] });
  expect(all(sheet, 'button')).toMatchObject([{ name: 'Rome', checked: true }, { name: 'Oslo', checked: false, description: 'no data' }]);
});

test('a sheet that is a chart has no grid', () => {
  const workbook = workbookOf({ type: 'chartsheet', drawings: [{ anchor, drawing: shape('Total') }] });
  const node = accessChartSheet(workbook, 0, chartWindowOf(workbook.sheets[0]!, { width: 400, height: 300 }), environment);
  expect(all(node, 'grid')).toEqual([]);
  expect(textIn(node)).toBe('Total');
});
