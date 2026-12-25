import { expect, test } from 'vitest';
import { cellName, parseCell, parseRange, rangeName } from '../refs.ts';
import { cellsOf } from './environment.ts';
import { geometryOf } from './geometry.ts';
import { currentRegion, dataEdge, type Direction, type Ground, neighbor, nextInSelection, withMerges } from './navigate.ts';
import { environment, type SheetInput, workbookOf } from './testing.ts';

const ground = (input: SheetInput): Ground => {
  const workbook = workbookOf(input), sheet = workbook.sheets[0]!;
  return { sheet, index: 0, geometry: geometryOf(workbook, sheet, environment.fonts), cells: cellsOf(workbook, environment) };
};
const nameOf = ({ row, column }: { row: number; column: number }) => cellName(row, column);

test('Ctrl and an arrow stop where data ends and begins', () => {
  const on = ground({ cells: { A1: 1, A2: 2, A3: 3, A7: 7, C3: 1 } });
  const go = (from: string, direction: Direction) => nameOf(dataEdge(on, parseCell(from)!, direction));
  expect(go('A1', 'down')).toBe('A3');
  expect(go('A3', 'down')).toBe('A7');
  expect(go('A7', 'down')).toBe('A1048576');
  expect(go('A7', 'up')).toBe('A3');
  expect(go('A3', 'right')).toBe('C3');
  expect(go('C3', 'right')).toBe('XFD3');
  expect(go('A5', 'up')).toBe('A3');
});

test('arrows pass hidden rows and merged cells', () => {
  const on = ground({ rows: { 2: { hidden: true } }, merges: ['B4:C5'] });
  const go = (from: string, direction: Direction) => nameOf(neighbor(on, parseCell(from)!, direction));
  expect(go('A1', 'down')).toBe('A3');
  expect(go('B4', 'right')).toBe('D4');
  expect(go('B4', 'down')).toBe('B6');
  expect(go('A1', 'up')).toBe('A1');
});

test('the region around a cell ends at empty rows and columns', () => {
  const on = ground({ cells: { B2: 1, C3: 1, D4: 1, F6: 1, B8: 1 } });
  expect(rangeName(currentRegion(on, parseCell('C3')!))).toBe('B2:D4');
  expect(rangeName(currentRegion(on, parseCell('H20')!))).toBe('H20');
  expect(rangeName(currentRegion(on, parseCell('E5')!))).toBe('B2:F6');
});

test('a selection takes in merged cells, and those they touch', () => {
  expect(rangeName(withMerges({ merges: ['B2:C3', 'C3:D4'].slice(0, 1).concat('D1:D2') }, parseRange('A2:C2')!))).toBe('A2:C3');
  expect(rangeName(withMerges({ merges: ['B2:C3', 'A3:A9'] }, parseRange('A2:B2')!))).toBe('A2:C9');
});

test('Tab goes around in the selection', () => {
  const on = ground({}), ranges = ['A1:B2', 'D4'].map((name) => parseRange(name)!), path = ['A1'];
  for (let i = 0; i < 5; i++) path.push(nameOf(nextInSelection(on, ranges, parseCell(path.at(-1)!)!, true)));
  expect(path).toEqual(['A1', 'B1', 'A2', 'B2', 'D4', 'A1']);
  expect(nameOf(nextInSelection(on, ranges, parseCell('A1')!, true, true))).toBe('D4');
});
