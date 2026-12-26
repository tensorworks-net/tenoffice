import { expect, test } from 'vitest';
import type { Drawing } from '../../core/drawing/model.ts';
import type { CellRange } from '../grid.ts';
import type { Scalar, Sheet } from '../model.ts';
import { parseCell, parseRange } from '../refs.ts';
import type { CellSource } from './environment.ts';
import { geometryOf } from './geometry.ts';
import { drawingAt, sheetHit } from './hit.ts';
import { mistakeAt } from './mistakes.ts';
import { noteRect, paintNotes } from './notes.ts';
import { paintActive, paintBackground } from './overlay.ts';
import { windowOf } from './panes.ts';
import { COLUMN, environment, leaves, type SheetInput, wordsIn, workbookOf } from './testing.ts';
import { sizeText, tooltipOf } from './tooltips.ts';

const ROW = 12.75;

// Places are in points from the corner of the first cell.
const over = (input: SheetInput, selection?: string) => {
  const workbook = workbookOf(input);
  const window = windowOf(workbook, 0, { row: 0, column: 0 }, { width: 600, height: 400 }, environment), { x, y } = window.cells;
  const range: CellRange | undefined = selection === undefined ? undefined : parseRange(selection)!;
  const at = (dx: number, dy: number) => sheetHit(workbook, 0, window, x + dx, y + dy, environment, range ? { selection: [range], active: { row: range.top, column: range.left } } : {});
  return { workbook, window, at };
};

test('a cell with its link and note, and the merged one', () => {
  const comment = { id: '1', cell: 'A1', text: { blocks: [] } };
  const link = { range: 'A1', link: { url: 'https://example.com', anchor: 'there' } };
  const { workbook, at } = over({ cells: { A1: 'x' }, comments: [comment], links: [link], merges: ['B2:C3'] }), hit = at(10, 5);
  expect(hit).toEqual({ type: 'cell', row: 0, column: 0, pane: 'main', link, comment });
  expect(tooltipOf(workbook, 0, hit)).toBe('https://example.com#there');
  expect(at(2.5 * COLUMN, 2.5 * ROW)).toMatchObject({ type: 'cell', row: 1, column: 1 });
});

test('headings, and the lines between them', () => {
  const { at } = over({ rows: { 2: { hidden: true } } });
  expect(at(COLUMN / 2, -5)).toEqual({ type: 'heading', kind: 'columns', index: 0 });
  expect(at(COLUMN - 1, -5)).toEqual({ type: 'headingEdge', kind: 'columns', index: 0 });
  expect(at(-5, ROW - 1)).toEqual({ type: 'headingEdge', kind: 'rows', index: 0 });
  expect(at(-5, ROW + 1)).toEqual({ type: 'headingEdge', kind: 'rows', index: 1 }); // pulls the hidden one out
  expect(at(-5, -5)).toEqual({ type: 'corner' });
});

test('the selection: its handle, its edge, and inside', () => {
  const { at } = over({}, 'B2:C3');
  expect(at(3 * COLUMN, 3 * ROW)).toEqual({ type: 'fillHandle' });
  expect(at(2 * COLUMN, ROW)).toEqual({ type: 'selectionEdge' });
  expect(at(1.5 * COLUMN, 1.5 * ROW)).toMatchObject({ type: 'cell', row: 1, column: 1 });
});

test('buttons in and beside cells', () => {
  const filter: Sheet['filter'] = { range: 'A1:A9', columns: { 0: { type: 'values', values: ['a', 'b'] } } };
  const validation = { ranges: 'B2', type: 'list', formulas: ['"x,y"'] } as const;
  const { workbook, at } = over({ cells: { A1: 'Head', C3: { value: true, format: { checkbox: true } } }, filter, validations: [validation] }, 'B2');
  const hit = at(COLUMN - 5, ROW - 5);
  expect(hit).toMatchObject({ type: 'filter', row: 0, column: 0, state: { filtered: true } });
  expect(tooltipOf(workbook, 0, hit)).toBe('Head: Equals "a", "b"');
  expect(at(2 * COLUMN + 5, 1.5 * ROW)).toMatchObject({ type: 'list', row: 1, column: 1 });
  expect(at(2.5 * COLUMN, 2.6 * ROW)).toEqual({ type: 'checkbox', row: 2, column: 2 });
});

test('a drawing lies over the cells', () => {
  const drawing: Drawing = { id: '1', type: 'shape', geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: 'FF0000' } }, link: { url: 'https://example.com' } };
  const { workbook, at } = over({ drawings: [{ anchor: { x: 100, y: 50, width: 40, height: 40 }, drawing }] }), hit = at(120, 70);
  expect(hit).toMatchObject({ type: 'drawing', item: { drawing: { id: '1' } } });
  const { drawings: _, ...bare } = environment;
  expect(drawingAt(workbook, 0, geometryOf(workbook, workbook.sheets[0]!, bare.fonts), 120, 70, bare)).toMatchObject({ item: { drawing: { id: '1' } } }); // before what paints it has come
  expect(tooltipOf(workbook, 0, hit)).toBe('https://example.com');
  expect(at(90, 70)?.type).toBe('cell');
});

test('what a column measures while it is sized is counted without its padding', () => {
  const { window: { geometry } } = over({});
  expect(sizeText(geometry, 'columns', geometry.columns.size(0))).toBe('Width: 8.43 (64 pixels)');
  expect(sizeText(geometry, 'rows', 15)).toBe('Height: 15 (20 pixels)');
});

test('what looks like a mistake', () => {
  const { workbook: { sheets: [sheet] } } = over({
    cells: {
      A1: '12', A2: 'ab', C1: { formula: '1/0', value: { error: '#DIV/0!' } },
      B1: { formula: 'A1*2', value: 2 }, B2: { formula: 'A9*3', value: 2 }, B3: { formula: 'A3*2', value: 2 },
    },
    ignoredErrors: [{ ranges: 'C1', kinds: ['evalError'] }],
  });
  expect(mistakeAt(sheet!, 0, 0, '12')).toBe('numberStoredAsText');
  expect(mistakeAt(sheet!, 1, 0, 'ab')).toBeUndefined();
  expect(mistakeAt(sheet!, 1, 1, 2)).toBe('formula');
  expect(mistakeAt(sheet!, 0, 2, { error: '#DIV/0!' })).toBeUndefined();
});

test('mistakes in tables, sums that leave something out, years, unlocked formulas', () => {
  const { workbook: { sheets: [sheet] } } = over({
    cells: {
      A1: 'Price', B1: 'Twice', A2: 1, A3: 2, A4: 3, A5: 4, B2: { formula: 'A2*2', value: 2 }, B3: { formula: 'A3*3', value: 6 }, B4: 7, B5: { formula: 'A5*2', value: 8 },
      D1: { formula: 'SUM(A2:A4)', value: 6 }, D2: { formula: 'SUM(A2:A5)', value: 10 }, D3: { formula: 'SUM(A2:A4,A5)', value: 10 }, D4: { formula: 'SUM(A2:A5,B2:B3)', value: 10 },
      F1: '1/2/98', F2: '3-Mar-21', F3: '1/2/1998', F5: { formula: '1+1', value: 2, format: { locked: false } },
    },
    tables: [{ id: '1', name: 'Table1', range: 'A1:B5', header: true, columns: [{ name: 'Price' }, { name: 'Twice', formula: 'A2*2' }] }],
  });
  const at = (name: string) => { const { row, column } = parseCell(name)!; return mistakeAt(sheet!, row, column, sheet!.grid.cell(row, column)?.value as Scalar); };
  expect(Object.fromEntries('B2 B3 B4 B5 D1 D2 D3 D4 F1 F2 F3 F5'.split(' ').map((name) => [name, at(name)]))).toEqual({
    B3: 'calculatedColumn', B4: 'calculatedColumn', D1: 'formulaRange', F1: 'twoDigitTextYear', F2: 'twoDigitTextYear', F5: 'unlockedFormula',
  });
});

test('notes that always show are painted where their window is', () => {
  const text = { blocks: [{ type: 'paragraph' as const, props: {}, content: [{ text: 'Look', props: {} }] }] };
  const { workbook, window: { geometry } } = over({ comments: [{ id: '1', cell: 'B2', text, visible: true }, { id: '2', cell: 'B3', text }] });
  const sheet = workbook.sheets[0]!;
  expect(wordsIn(paintNotes(workbook, sheet, { x: 0, y: 0, width: 500, height: 500 }, geometry, environment))).toEqual(['Look']);
  expect(noteRect(sheet.comments![0]!, geometry)!.x).toBeGreaterThan(2 * COLUMN);
});

test('around the active cell: what its formula fills', () => {
  const cells = { A1: { formula: 'SEQUENCE(3)', value: 1, dynamic: true }, B1: { formula: 'C1:C3', value: 1 } };
  const { workbook, window: { geometry } } = over({ cells });
  const filled = (sheet: number, row: number, column: number): CellRange | undefined =>
    (sheet === 0 && row < 3 && column < 2 ? { top: 0, left: column, bottom: 2, right: column } : undefined);
  const source: CellSource = { value: () => 1, evaluate: () => null, filled, remember: (_, __, make) => make() };
  const paint = (row: number, column: number) => paintActive(workbook, 0, { row, column }, geometry, { ...environment, cells: source });
  expect(paint(1, 0)).toHaveLength(1);
  expect(paint(1, 1)).toEqual([]);                   // an array formula of old, which does not spill
});

test('the picture behind a sheet is repeated', () => {
  const { workbook } = over({ background: 'p' });
  const [item] = leaves(paintBackground(workbook, 0, { x: 0, y: 0, width: 100, height: 100 }, { ...environment, images: () => ({ width: 30, height: 20 }) }));
  expect(item).toMatchObject({ type: 'path', fill: { type: 'pattern', width: 30, height: 20 } });
});
