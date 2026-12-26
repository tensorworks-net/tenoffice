import { expect, test } from 'vitest';
import { flatMapOf, projectionOf, readGeography, ringsOf, type Geography } from './geography.ts';
import { stored } from './testing.ts';

test('points are steps from one to the next, in a compressed form', () => {
  // The example in the description of Bing's algorithm.
  const [ring] = ringsOf('1,vx1vilihnM6hR7mEl2Q');
  expect([...ring!].map((degrees) => Number(degrees.toFixed(5)))).toEqual([-110.72522, 35.89431, -110.72578, 35.89393, -110.72606, 35.89374, -110.72662, 35.89337]);
  expect(ringsOf()).toEqual([]);
});

test('names lead to places, and these to regions', () => {
  const place = 'latitude="1.5" longitude="32.2"', cache = '<cx:clear xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex">'
    + `<cx:geoLocationQueryResults><cx:geoLocationQueryResult><cx:geoLocationQuery countryRegion="Uganda!" entityType="countryRegion"/><cx:geoLocations><cx:geoLocation ${place} entityName="Uganda"/></cx:geoLocations></cx:geoLocationQueryResult></cx:geoLocationQueryResults>`
    + '<cx:geoDataEntityQueryResults><cx:geoDataEntityQueryResult><cx:geoData entityName="Uganda" entityId="240"><cx:geoPolygons><cx:geoPolygon pcaRings="1,vx1vilihnM6hR7mEl2Q"/></cx:geoPolygons><cx:copyrights><cx:copyright>Somebody</cx:copyright></cx:copyrights></cx:geoData></cx:geoDataEntityQueryResult></cx:geoDataEntityQueryResults>'
    + `<cx:geoDataPointToEntityQueryResults><cx:geoDataPointToEntityQueryResult><cx:geoDataPointToEntityQuery entityType="countryRegion" entityId="240"/><cx:geoDataPointQuery entityType="countryRegion" ${place}/></cx:geoDataPointToEntityQueryResult></cx:geoDataPointToEntityQueryResults></cx:clear>`;
  const geography = readGeography(`<cx:geography projectionType="mercator" attribution="By them"><cx:geoCache provider="{1}"><cx:binary>${stored(cache)}</cx:binary></cx:geoCache></cx:geography>`);
  expect(geography).toMatchObject({ projection: 'mercator', attribution: 'By them', owners: ['Somebody'], regions: [{ id: '240', name: 'Uganda' }] });
  expect([...geography.found]).toEqual([['Uganda!', '240'], ['Uganda', '240']]);
  expect(geography.regions[0]!.rings[0]).toHaveLength(8);
});

test('a damaged cache is no map', () => {
  expect(readGeography('<cx:geography><cx:geoCache><cx:binary>AAAA</cx:binary></cx:geoCache></cx:geography>').regions).toEqual([]);
});

test('projections keep the middle in the middle and north above south', () => {
  for (const name of ['mercator', 'miller', 'robinson', 'albers', undefined]) {
    const project = projectionOf(name, [-120, 20, -70, 50]);
    expect(project(-95, 45)[1]).toBeLessThan(project(-95, 25)[1]);
    expect(project(-100, 35)[0]).toBeLessThan(project(-90, 35)[0]);
  }
  expect(projectionOf('robinson', [-180, -90, 180, 90])(180, 90).map(Math.abs)).toEqual([180 * 0.5322, 180 * 0.5072]);
  expect(projectionOf('mercator', [0, 0, 1, 1])(0, 0)[1]).toBeCloseTo(0);
});

test('a map is laid flat once, with the north at the top', () => {
  const geography: Geography = { projection: 'mercator', owners: [], found: new Map(), regions: [{ id: 'a', name: 'A', rings: [Float64Array.of(10, 0, 20, 0, 20, 10)] }] };
  const map = flatMapOf(geography), [ring] = map.regions[0]!.rings;
  expect(map).toMatchObject({ x: 10, width: 10 });
  expect(ring![5]).toBe(map.y);
  expect(ring![3]).toBeCloseTo(map.y + map.height);
  expect(flatMapOf(geography)).toBe(map);
  expect(flatMapOf({ ...geography, regions: [] })).toMatchObject({ width: 0, height: 0 });
});
