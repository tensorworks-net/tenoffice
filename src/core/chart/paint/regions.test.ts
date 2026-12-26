import { expect, test } from 'vitest';
import type { Chart, Regions } from '../model.ts';
import { data, everyItem, painted, series, stored, textsIn } from '../testing.ts';

// Each region with its outline as files have it.
const regionsOf = (rings: Readonly<Record<string, string>>): Regions => {
  const all = Object.entries(rings).map(([name, ring]) => `<cx:geoDataEntityQueryResult><cx:geoData entityName="${name}" entityId="${name}"><cx:geoPolygons><cx:geoPolygon pcaRings="1,${ring}"/></cx:geoPolygons></cx:geoData></cx:geoDataEntityQueryResult>`);
  const cache = `<cx:clear xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex"><cx:geoDataEntityQueryResults>${all.join('')}</cx:geoDataEntityQueryResults></cx:clear>`;
  return { labels: 'all', extra: `<cx:geography projectionType="mercator"><cx:geoCache><cx:binary>${stored(cache)}</cx:binary></cx:geoCache></cx:geography>` };
};
const map = (regions: Regions, ...values: number[]): Chart => ({ plots: [{ id: '1', type: 'map' }], axes: [], series: [series(0, 'All', data('A', 'B'), data(...values), { regions })] });
const pathOf = (chart: Chart, point: number) => [...everyItem(painted(chart).scene)].find(({ source, type }) => type === 'path' && JSON.stringify(source) === JSON.stringify({ element: 'series', series: 0, point }));

const COAST = 'vx1vilihnM6hR7mEl2Q';        // four points not far from each other

test('a map fills its place, and is the same after a value has changed', () => {
  const regions = regionsOf({ A: COAST }), before = pathOf(map(regions, 1, 2), 0), after = pathOf(map(regions, 5, 2), 0);
  expect(before).toMatchObject({ path: [['M', expect.any(Number), expect.any(Number)], { 0: 'L' }, { 0: 'L' }, { 0: 'L' }, ['Z']] });
  expect(after).toMatchObject({ path: before!.type === 'path' ? before!.path : [] });
  expect(textsIn(painted(map(regions, 1, 2)))).toContain('A');
});

test('what is too small to be drawn on a map has no name there', () => {
  const chart = map(regionsOf({ A: COAST, B: 'AA' }), 1, 2);  // a thousandth of a degree, and a point half a world away
  expect(textsIn(painted(chart))).not.toContain('A');
  expect(JSON.stringify(painted(chart).scene)).not.toMatch(/null/); // which is what NaN and Infinity become
});
