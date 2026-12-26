import { expect, test } from 'vitest';
import { geographyOf, prepareGeography, projectionOf, readGeography, ringsOf, type Geography } from './geography.ts';
import { polygon, stored } from './testing.ts';

const NAMESPACE = 'xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex"';
const said = (...regions: readonly (readonly [name: string, polygons: string, more?: string])[]): string => {
  const all = regions.map(([name, polygons, more = ''], i) => `<cx:geoDataEntityQueryResult><cx:geoData entityName="${name}" entityId="${i}" ${more}><cx:geoPolygons>${polygons}</cx:geoPolygons></cx:geoData></cx:geoDataEntityQueryResult>`);
  return `<cx:geography projectionType="mercator"><cx:geoCache><cx:binary>${stored(`<cx:clear ${NAMESPACE}><cx:geoDataEntityQueryResults>${all.join('')}</cx:geoDataEntityQueryResults></cx:clear>`)}</cx:binary></cx:geoCache></cx:geography>`;
};
const pointsOf = ({ regions }: Geography): number[][] => regions.map(({ rings }) => rings.map((ring) => ring.length / 2));

test('points are steps from one to the next, in a compressed form', () => {
  // The example in the description of Bing's algorithm.
  const [ring] = ringsOf(new TextEncoder().encode('<cx:geoPolygon numPoints="4" pcaRings="1,vx1vilihnM6hR7mEl2Q"/>'));
  expect([...ring!].map((degrees) => Number(degrees.toFixed(5)))).toEqual([-110.72522, 35.89431, -110.72578, 35.89393, -110.72606, 35.89374, -110.72662, 35.89337]);
});

test('points that are not seen beside the one before are left out, and rings that come to nothing', () => {
  const island = polygon([2, 2], [2.01, 2], [2.01, 2.01]), coast = polygon([0, 0], [0.004, 0], [1, 0], [1, 0.004], [1, 1], [0, 1]);
  expect(pointsOf(readGeography(said(['all', coast + island])))).toEqual([[6, 3]]);
  expect(pointsOf(readGeography(said(['all', coast + island], ['far', polygon([-170, -50], [170, -50], [170, 50])])))).toEqual([[4], [3]]);
  const north = polygon([0, 80], [0.01, 80], [1, 80], [1, 81]);
  expect(pointsOf(readGeography(said(['all', north], ['far', polygon([-170, -50], [170, -50], [170, 50])])))).toEqual([[4], [3]]); // which are far apart on a map of Mercator's
});

test('names lead to places, and these to regions', () => {
  const place = 'latitude="1.5" longitude="32.2"', cache = '<cx:clear xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex">'
    + `<cx:geoLocationQueryResults><cx:geoLocationQueryResult><cx:geoLocationQuery countryRegion="Uganda!" entityType="countryRegion"/><cx:geoLocations><cx:geoLocation ${place} entityName="Uganda"/></cx:geoLocations></cx:geoLocationQueryResult></cx:geoLocationQueryResults>`
    + '<cx:geoDataEntityQueryResults><cx:geoDataEntityQueryResult><cx:geoData entityName="Uganda" entityId="240"><cx:geoPolygons><cx:geoPolygon pcaRings="1,vx1vilihnM6hR7mEl2Q"/></cx:geoPolygons><cx:copyrights><cx:copyright>Somebody</cx:copyright></cx:copyrights></cx:geoData></cx:geoDataEntityQueryResult></cx:geoDataEntityQueryResults>'
    + `<cx:geoDataPointToEntityQueryResults><cx:geoDataPointToEntityQueryResult><cx:geoDataPointToEntityQuery entityType="countryRegion" entityId="240"/><cx:geoDataPointQuery entityType="countryRegion" ${place}/></cx:geoDataPointToEntityQueryResult></cx:geoDataPointToEntityQueryResults></cx:clear>`;
  const geography = readGeography(`<cx:geography projectionType="mercator" attribution="By them"><cx:geoCache provider="{1}"><cx:binary>${stored(cache)}</cx:binary></cx:geoCache></cx:geography>`);
  expect(geography).toMatchObject({ attribution: 'By them', owners: ['Somebody'], regions: [{ id: '240' }] });
  expect([...geography.found]).toEqual([['Uganda!', '240'], ['Uganda', '240']]);
  expect(geography.regions[0]!.rings[0]).toHaveLength(8);
});

test('what was prepared is the same, and is there when it is asked for', async () => {
  const regions = { extra: said(['Ägypten', polygon([0, 0], [3, 0], [3, 2]), 'west="0" south="0" east="3" north="2"'], ['Island', '']) };
  await prepareGeography(regions);
  const found = geographyOf(regions);
  expect(found).toEqual(readGeography(regions.extra));
  expect(found).toMatchObject({ x: 0, width: expect.closeTo(3), regions: [{ id: '0' }, { id: '1', rings: [] }] });
  expect(found!.found.get('Ägypten')).toBe('0');
  expect(geographyOf(regions)).toBe(found);
});

test('a damaged cache is no map', async () => {
  const regions = { extra: '<cx:geography><cx:geoCache><cx:binary>AAAA</cx:binary></cx:geoCache></cx:geography>' };
  expect(readGeography(regions.extra).regions).toEqual([]);
  await prepareGeography(regions);
  expect(geographyOf(regions)).toMatchObject({ regions: [], width: 0, height: 0 });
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

test('the north is at the top', () => {
  const { x, y, width, height, regions: [region] } = readGeography(said(['A', polygon([10, 0], [20, 0], [20, 10])])), [ring] = region!.rings;
  expect([x, width]).toEqual([10, 10]);
  expect(ring![5]).toBe(y);
  expect(ring![3]).toBeCloseTo(y + height);
});
