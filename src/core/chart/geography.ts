// The shapes of countries, states and so on. Excel gets them from a service and keeps what it got in the file: XML that
// is deflated and in base64 (cx:geoCache/cx:binary). It tells where a name is, which region is at that point, and that
// region's outline, in the compressed form that Bing's maps have for points.
import { fromBase64 } from '../base64.ts';
import { inflate } from '../package/inflate.ts';
import { attribute, child, elements, parseXml, textContent, type XmlElement } from '../package/xml.ts';
import type { Rect } from '../paint/scene.ts';
import type { Regions } from './model.ts';

export type Ring = Float64Array;           // x, y, x, y… for a coast can have a hundred thousand points

export interface Region {
  readonly id: string;
  readonly name: string;
  readonly rings: readonly Ring[];         // longitudes and latitudes, in degrees
}

export interface Geography {
  readonly projection?: string;            // mercator, miller, robinson or albers
  readonly attribution?: string;
  readonly owners: readonly string[];
  readonly regions: readonly Region[];
  readonly found: ReadonlyMap<string, string>; // names to the ids of regions
}

const known = new WeakMap<Regions, Geography>(); // megabytes that every repaint would read again

export function geographyOf(regions: Regions | undefined): Geography | undefined {
  if (!regions?.extra) return undefined;
  const found = known.get(regions) ?? readGeography(regions.extra);
  known.set(regions, found);
  return found;
}

export function readGeography(xml: string): Geography {
  const said = parseXml(xml), projection = attribute(said, 'projectionType'), attribution = attribute(said, 'attribution');
  const regions = new Map<string, Region>(), found = new Map<string, string>(), owners = new Set<string>();
  for (const binary of elements(child(said, 'cx:geoCache'), 'cx:binary')) {
    const cache = unpack(textContent(binary));
    for (const result of results(cache, 'geoDataEntityQuery')) {
      const region = child(result, 'cx:geoData'), id = attribute(region, 'entityId');
      if (id === undefined) continue;
      const rings = [...elements(child(region, 'cx:geoPolygons'), 'cx:geoPolygon')].flatMap((polygon) => ringsOf(attribute(polygon, 'pcaRings')));
      regions.set(id, { id, name: attribute(region, 'entityName') ?? '', rings });
      for (const owner of elements(child(region, 'cx:copyrights'), 'cx:copyright')) owners.add(textContent(owner));
    }
    const at = new Map([...results(cache, 'geoDataPointToEntityQuery')].map((result) => [pointOf(child(result, 'cx:geoDataPointQuery')), attribute(child(result, 'cx:geoDataPointToEntityQuery'), 'entityId')]));
    for (const result of results(cache, 'geoLocationQuery')) {
      const query = child(result, 'cx:geoLocationQuery'), id = at.get(pointOf(child(result, 'cx:geoLocations', 'cx:geoLocation')));
      const name = query && LEVELS.map((level) => attribute(query, level)).find((value) => value !== undefined);
      if (name !== undefined && id !== undefined) found.set(name, id);
    }
  }
  for (const { name, id } of regions.values()) if (!found.has(name)) found.set(name, id);
  return { ...(projection && { projection }), ...(attribution && { attribution }), owners: [...owners].sort(), regions: [...regions.values()], found };
}

const LEVELS = ['postalCode', 'adminDistrict2', 'adminDistrict', 'countryRegion', 'address']; // of a query for a place, the narrowest first
const END = [1, 0, 0, 255, 255];           // of deflated data, which Excel leaves out

function unpack(data: string): XmlElement | undefined {
  const bytes = fromBase64(data);
  try {
    return bytes.length ? parseXml(inflate(ended(bytes))) : undefined;
  } catch {
    return undefined;                      // the chart is drawn without its map
  }
}

function ended(bytes: Uint8Array): Uint8Array {
  const all = new Uint8Array(bytes.length + END.length);
  all.set(bytes);
  all.set(END, bytes.length);
  return all;
}

const results = (cache: XmlElement | undefined, query: string): Iterable<XmlElement> => elements(child(cache, `cx:${query}Results`), `cx:${query}Result`);
const pointOf = (element: XmlElement | undefined): string => `${attribute(element, 'latitude')} ${attribute(element, 'longitude')}`;

const LETTERS = new Uint8Array(128);
[...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'].forEach((letter, i) => { LETTERS[letter.charCodeAt(0)] = i; });
const UNIT = 1e-5;

// '1,ring,ring…'. A ring is a list of steps from point to point. Both parts of a step are made positive (0, -1, 1, -2…
// become 0, 1, 2, 3…) and paired into one number, which is written five bits at a time, the last ones first; 32 is
// added to all but a number's last letter.
export const ringsOf = (packed = ''): Ring[] => packed.split(',').slice(1).map((ring) => {
  const places: number[] = [];
  let x = 0, y = 0, number = 0, scale = 1;
  for (let i = 0; i < ring.length; i++) {
    const value = LETTERS[ring.charCodeAt(i)] ?? 0;
    number += (value % 32) * scale;
    scale *= 32;
    if (value >= 32) continue;
    const diagonal = Math.floor((Math.sqrt(8 * number + 5) - 1) / 2), down = number - (diagonal * (diagonal + 1)) / 2;
    x += signed(diagonal - down);
    y += signed(down);
    places.push(x * UNIT, y * UNIT);
    number = 0;
    scale = 1;
  }
  return Float64Array.from(places);
});

const signed = (value: number): number => (value % 2 ? -(value + 1) / 2 : value / 2);

// ---- projections ----

type Projection = (longitude: number, latitude: number) => readonly [x: number, y: number]; // in degrees at the equator, y downwards

type Bounds = readonly [west: number, south: number, east: number, north: number];

const RADIANS = Math.PI / 180;
const stretched = (part: number): Projection => (longitude, latitude) =>
  [longitude, -Math.log(Math.tan(Math.PI / 4 + (Math.min(Math.max(latitude, -84), 84) * RADIANS * part) / 2)) / RADIANS / part];

// Robinson's table: how long a parallel is and how far from the equator, every five degrees.
const LENGTHS = [1, 0.9986, 0.9954, 0.99, 0.9822, 0.973, 0.96, 0.9427, 0.9216, 0.8962, 0.8679, 0.835, 0.7986, 0.7597, 0.7186, 0.6732, 0.6213, 0.5722, 0.5322];
const DISTANCES = [0, 0.062, 0.124, 0.186, 0.248, 0.31, 0.372, 0.434, 0.4958, 0.5571, 0.6176, 0.6769, 0.7346, 0.7903, 0.8435, 0.8936, 0.9394, 0.9761, 1];
function robinson(longitude: number, latitude: number): readonly [number, number] {
  const at = Math.min(Math.abs(latitude), 90) / 5, i = Math.min(Math.floor(at), 17), between = (table: readonly number[]): number => table[i]! + (table[i + 1]! - table[i]!) * (at - i);
  return [longitude * between(LENGTHS), -Math.sign(latitude) * between(DISTANCES) * 0.5072 * 180];
}

// Albers' cone, which cuts the globe at a sixth of the way from either end of what is shown.
function albers([west, south, east, north]: Bounds): Projection {
  const low = Math.sin((south + (north - south) / 6) * RADIANS), high = (north - (north - south) / 6) * RADIANS, middle = (west + east) / 2;
  const n = (low + Math.sin(high)) / 2 || 1e-6, c = 1 - low * low + 2 * n * low;
  const radius = (latitude: number): number => Math.sqrt(Math.max(0, c - 2 * n * Math.sin(latitude * RADIANS))) / n, start = radius((south + north) / 2);
  return (longitude, latitude) => {
    const angle = n * (longitude - middle) * RADIANS, r = radius(latitude);
    return [(r * Math.sin(angle)) / RADIANS, -(start - r * Math.cos(angle)) / RADIANS];
  };
}

// Where a file does not say, the world is drawn as Robinson did, and a part of it as Mercator did.
export function projectionOf(name: string | undefined, bounds: Bounds): Projection {
  if (name === 'albers') return albers(bounds);
  if (name === 'miller') return stretched(0.8);
  if (name === 'robinson' || (!name && bounds[2] - bounds[0] > 180)) return robinson;
  return stretched(1);
}

// ---- on paper ----

export interface FlatMap extends Rect {    // in the measure of the projection
  readonly regions: readonly { readonly id: string; readonly rings: readonly Ring[] }[];
}

const flat = new WeakMap<Geography, FlatMap>();

// It is the same at every size and in every color, and takes a second where coasts are as fine as Excel has them.
export function flatMapOf(geography: Geography): FlatMap {
  const found = flat.get(geography) ?? flatten(geography);
  flat.set(geography, found);
  return found;
}

function flatten({ regions, projection }: Geography): FlatMap {
  const project = projectionOf(projection, boundsOf(regions));
  const flattened = (ring: Ring): Ring => {
    const places = new Float64Array(ring.length);
    for (let i = 0; i < ring.length; i += 2) [places[i], places[i + 1]] = project(ring[i]!, ring[i + 1]!);
    return places;
  };
  const all = regions.map(({ id, rings }) => ({ id, rings: rings.map(flattened) })), [x, y, right, bottom] = boundsOf(all);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y), regions: all };
}

function boundsOf(regions: readonly { readonly rings: readonly Ring[] }[]): Bounds {
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { rings } of regions) for (const ring of rings) for (let i = 0; i < ring.length; i += 2) {
    west = Math.min(west, ring[i]!); east = Math.max(east, ring[i]!);
    south = Math.min(south, ring[i + 1]!); north = Math.max(north, ring[i + 1]!);
  }
  return [west, south, east, north];
}
