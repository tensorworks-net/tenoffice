import { expect, test } from 'vitest';
import { toBase64 } from '../base64.ts';
import { projectionOf, readGeography, ringsOf } from './geography.ts';

// Deflated data in one stored block that is not marked as the last, as Excel leaves it.
const stored = (text: string): string => {
  const bytes = new TextEncoder().encode(text), { length } = bytes;
  return toBase64(Uint8Array.of(0, length & 255, length >> 8, ~length & 255, (~length >> 8) & 255, ...bytes));
};

test('points are steps from one to the next, in a compressed form', () => {
  // The example in the description of Bing's algorithm.
  const [ring] = ringsOf('1,vx1vilihnM6hR7mEl2Q');
  expect(ring!.map((place) => place.map((degrees) => Number(degrees.toFixed(5))))).toEqual([[-110.72522, 35.89431], [-110.72578, 35.89393], [-110.72606, 35.89374], [-110.72662, 35.89337]]);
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
  expect(geography.regions[0]!.rings[0]).toHaveLength(4);
});

test('a damaged cache is no map', () => {
  expect(readGeography('<cx:geography><cx:geoCache><cx:binary>AAAA</cx:binary></cx:geoCache></cx:geography>').regions).toEqual([]);
});

test('projections keep the middle in the middle and north above south', () => {
  for (const name of ['mercator', 'miller', 'robinson', 'albers', undefined]) {
    const project = projectionOf(name, [-120, 20, -70, 50]);
    expect(project([-95, 45])[1]).toBeLessThan(project([-95, 25])[1]);
    expect(project([-100, 35])[0]).toBeLessThan(project([-90, 35])[0]);
  }
  expect(projectionOf('robinson', [-180, -90, 180, 90])([180, 90]).map(Math.abs)).toEqual([180 * 0.5322, 180 * 0.5072]);
  expect(projectionOf('mercator', [0, 0, 1, 1])([0, 0])[1]).toBeCloseTo(0);
});
