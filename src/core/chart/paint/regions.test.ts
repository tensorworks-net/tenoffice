import { expect, test } from 'vitest';
import type { Chart, Regions } from '../model.ts';
import { data, environment, everyItem, painted, polygon, series, stored, textsIn } from '../testing.ts';
import { paintAnyChart } from './complete.ts';
import { paintChart } from './paint.ts';

const regionsOf = (outlines: Readonly<Record<string, string>>): Regions => {
  const all = Object.entries(outlines).map(([name, outline]) => `<cx:geoDataEntityQueryResult><cx:geoData entityName="${name}" entityId="${name}"><cx:geoPolygons>${outline}</cx:geoPolygons></cx:geoData></cx:geoDataEntityQueryResult>`);
  const cache = `<cx:clear xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex"><cx:geoDataEntityQueryResults>${all.join('')}</cx:geoDataEntityQueryResults></cx:clear>`;
  return { labels: 'all', extra: `<cx:geography projectionType="mercator"><cx:geoCache><cx:binary>${stored(cache)}</cx:binary></cx:geoCache></cx:geography>` };
};
const map = (regions: Regions, ...values: number[]): Chart => ({ plots: [{ id: '1', type: 'map' }], axes: [], series: [series(0, 'All', data('A', 'B'), data(...values), { regions })] });
const pathOf = (chart: Chart, point: number) => [...everyItem(painted(chart).scene)].find(({ source, type }) => type === 'path' && JSON.stringify(source) === JSON.stringify({ element: 'series', series: 0, point }));

const COAST = polygon([-110.7252, 35.8943], [-110.7258, 35.8939], [-110.7261, 35.8937], [-110.7266, 35.8934]);

test('a map fills its place, and is the same after a value has changed', () => {
  const regions = regionsOf({ A: COAST }), before = pathOf(map(regions, 1, 2), 0), after = pathOf(map(regions, 5, 2), 0);
  expect(before).toMatchObject({ path: [['M', expect.any(Number), expect.any(Number)], { 0: 'L' }, { 0: 'L' }, { 0: 'L' }, ['Z']] });
  expect(after).toMatchObject({ path: before!.type === 'path' ? before!.path : [] });
  expect(textsIn(painted(map(regions, 1, 2)))).toContain('A');
});

test('what is too small to be drawn on a map has no name there', () => {
  const chart = map(regionsOf({ A: COAST, B: polygon([0, 0], [1, 0], [1, 1]) }), 1, 2); // a thousandth of a degree, and one half a world away
  expect(textsIn(painted(chart))).not.toContain('A');
  expect(JSON.stringify(painted(chart).scene)).not.toMatch(/null/); // which is what NaN and Infinity become
});

test('without what draws maps nothing is there, but whoever writes a file has it', () => {
  const chart = map(regionsOf({ A: COAST }), 1, 2), { maps: _, ...without } = environment, paths = (paint: typeof paintChart): number => [...everyItem(paint({ ...chart }, 400, 300, without))].filter(({ source }) => JSON.stringify(source)?.includes('"series"')).length;
  expect(paths(paintChart)).toBe(0);
  expect(paths(paintAnyChart)).toBeGreaterThan(0);
});
