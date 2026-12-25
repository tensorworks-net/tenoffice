import { expect, test } from 'vitest';
import { data, series } from '../testing.ts';
import { branchesOf, type Branch } from './branches.ts';
import { plotViews } from './data.ts';
import { squares } from './hierarchy.ts';

test('rectangles as large as the numbers say, as near to squares as can be', () => {
  const area = { x: 10, y: 20, width: 60, height: 40 }, found = squares([6, 6, 4, 3, 2, 2, 1], area);
  expect(found.map(({ width, height }) => width * height)).toEqual([6, 6, 4, 3, 2, 2, 1].map((size) => expect.closeTo(size * 100, 6) as number));
  expect(found[0]).toEqual({ x: 10, y: 20, width: 30, height: 20 });
  expect(found[1]).toEqual({ x: 10, y: 40, width: 30, height: 20 });
  for (const { x, y, width, height } of found) expect(x >= 10 && y >= 20 && x + width <= 70.001 && y + height <= 60.001).toBe(true);
  expect(squares([0, 0], area).every(({ width, height }) => width * height === 0)).toBe(true);
  expect(squares([1e-300, 1e-300], area).map(({ width }) => width)).toEqual([30, 30]);
});

test('levels of names become branches, the largest first', () => {
  const names = { values: ['Novels', 'Poems', null, 'Chess'], levels: [['Books', null, 'Music', 'Games']] }, sizes = data(2, 5, 9, 1);
  const [view] = plotViews({ plots: [{ id: '1', type: 'treemap' }], axes: [], series: [series(0, 'All', names, sizes)] })[0]!.series;
  const said = (branches: readonly Branch[]): unknown[] => branches.map(({ name, size, children }) => (children.length ? [name, size, said(children)] : [name, size]));
  expect(said(branchesOf(view!.series))).toEqual([['Music', 9], ['Books', 7, [['Poems', 5], ['Novels', 2]]], ['Games', 1, [['Chess', 1]]]]);
});

test('values without names are numbered', () => {
  const [view] = plotViews({ plots: [{ id: '1', type: 'sunburst' }], axes: [], series: [series(0, 'All', undefined, data(2, 5, 0, 1))] })[0]!.series;
  expect(branchesOf(view!.series).map(({ name, size }) => [name, size])).toEqual([['2', 5], ['1', 2], ['4', 1]]);
});

test('branches and leaves are counted as they come, for looks and labels of their own', () => {
  const names = { values: ['Novels', 'Poems', null, 'Chess'], levels: [['Books', null, 'Music', 'Games']] }, sizes = data(2, 5, 9, 1);
  const [view] = plotViews({ plots: [{ id: '1', type: 'sunburst' }], axes: [], series: [series(0, 'All', names, sizes)] })[0]!.series;
  const counted = (branches: readonly Branch[]): [string, number, number][] => branches.flatMap(({ name, index, row, children }) => [[name, index, row], ...counted(children)] as [string, number, number][]);
  expect(counted(branchesOf(view!.series)).toSorted((a, b) => a[1] - b[1])).toEqual([['Books', 0, 0], ['Novels', 1, 0], ['Poems', 2, 1], ['Music', 3, 2], ['Games', 4, 3], ['Chess', 5, 3]]);
});
