import { expect, test } from 'vitest';
import type { Shape } from '../../../core/drawing/model.ts';
import type { Scene } from '../../../core/paint/scene.ts';
import type { Slicer, SlicerItems } from '../../model.ts';
import { drawingsIn, paintDrawings } from '../drawings.ts';
import { geometryOf } from '../geometry.ts';
import { environment, fillsIn, type SheetInput, textsIn, wordsIn, workbookOf } from '../testing.ts';
import { selectionText } from './timeline.ts';

const drawing: Shape = { type: 'shape', id: '1', name: 'City' };
const table = { id: '7', name: 'Table1', range: 'A1:B5', columns: [{ name: 'City' }, { name: 'Size' }] };
const cells = { A1: 'City', A2: 'Rome', A3: 'Oslo', A4: 'Rome', B2: 10, B3: 9, B4: 9, B5: 1 };

function paint(slicer: Slicer, sheet: SheetInput = {}, height = 200): Scene {
  const workbook = workbookOf({ cells, tables: [table], ...sheet, drawings: [{ anchor: { x: 0, y: 0, width: 140, height }, drawing, slicer }] });
  const geometry = geometryOf(workbook, workbook.sheets[0]!, environment.fonts);
  return paintDrawings(workbook, 0, drawingsIn(workbook.sheets[0]!, geometry, { x: 0, y: 0, width: 500, height: 500 }), geometry, environment);
}
const ofTable = (column: number, descending = false): SlicerItems => ({ from: 'table', table: '7', column, descending });

test('the buttons are what the column has now, each once, numbers by their size and nothing at the end', () => {
  expect(wordsIn(paint({ caption: 'City', items: ofTable(0) }))).toEqual(['City', 'Oslo', 'Rome', '(blank)']);
  expect(wordsIn(paint({ items: ofTable(1) }))).toEqual(['1', '9', '10']);
  expect(wordsIn(paint({ items: ofTable(1, true) }))).toEqual(['10', '9', '1']);
});

test('buttons that the filter of the table lets through have another color', () => {
  const filter = { range: 'A1:B5', columns: { 0: { type: 'values', values: ['oslo'] } } } as const;
  const colors = (sheet?: SheetInput): string[] => fillsIn(paint({ items: ofTable(0) }, sheet)).slice(1).map(({ color }) => color);
  const [chosen, other, blank] = colors({ tables: [{ ...table, filter }] });
  expect(other).toBe('FFFFFF');
  expect(blank).toBe('FFFFFF');
  expect(colors()).toEqual([chosen, chosen, chosen]);
});

test('buttons stand in columns, and a bar beside them says that there are more', () => {
  const list = ['a', 'b', 'c', 'd'].map((text) => ({ text })), slicer: Slicer = { columns: 2, items: { from: 'pivot', list } };
  const [a, b, c] = textsIn(paint(slicer));
  expect(b).toMatchObject({ y: a!.y });
  expect(c).toMatchObject({ x: a!.x });
  expect(b!.x).toBeGreaterThan(a!.x);
  expect(fillsIn(paint(slicer, {}, 40)).length).toBe(fillsIn(paint(slicer)).length + 2);
});

const YEAR = { from: 'dates', level: 'months', start: '2026-01-01', end: '2027-01-01' } as const;

test('a timeline says in words what is chosen', () => {
  expect(selectionText(YEAR)).toBe('All Periods');
  expect(selectionText({ ...YEAR, chosen: { start: '2026-08-01', end: '2026-10-31' } })).toBe('Aug - Oct 2026');
  expect(selectionText({ ...YEAR, level: 'quarters', chosen: { start: '2026-04-01', end: '2026-06-30' } })).toBe('Q2 2026');
  expect(selectionText({ ...YEAR, level: 'years', end: '2029-01-01', chosen: { start: '2026-01-01', end: '2027-12-31' } })).toBe('2026 - 2027');
});

test('a timeline shows its periods from where it is scrolled to', () => {
  const words = wordsIn(paint({ caption: 'Day', items: { ...YEAR, scroll: '2026-03-01' } }));
  expect(words.slice(0, 7)).toEqual(['Day', 'All Periods', 'MONTHS', '2026', 'MAR', 'APR', 'MAY']);
  expect(wordsIn(paint({ items: { ...YEAR, hides: ['selection', 'level'] } }))[0]).toBe('2026');
});
