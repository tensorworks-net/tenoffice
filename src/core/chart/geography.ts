// The shapes of countries, states and so on. Excel gets them from a service and keeps what it got in the file: XML that
// is deflated and in base64 (cx:geoCache/cx:binary). It tells where a name is, which region is at that point, and that
// region's outline, in the compressed form that Bing's maps have for points. Coasts can come to millions of these, so
// they are never made a tree, and only as many are kept as can be seen.
import { fromBase64 } from '../base64.ts';
import { inflate } from '../package/inflate.ts';
import { attribute, child, elements, parseXml, textContent, type XmlElement } from '../package/xml.ts';
import type { Rect } from '../paint/scene.ts';
import type { Regions } from './model.ts';

export type Ring = Float64Array;           // x, y, x, y…

export interface Region {
  readonly id: string;
  readonly rings: readonly Ring[];
}

// Laid flat, so that it only has to be made larger or smaller, whatever its colors are.
export interface Geography extends Rect {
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

// So that `geographyOf` has it when it is asked: unpacked by the browser, and read a little at a time, while the page goes on
// with other things.
export async function prepareGeography(regions: Regions): Promise<void> {
  if (!regions.extra || known.has(regions) || !globalThis.DecompressionStream) return;
  const { rest, contents } = without('binary', inText(regions.extra)), caches: Uint8Array[] = [];
  for (const packed of contents) {
    const bytes = ended(fromBase64(packed));
    caches.push(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer().then((all) => new Uint8Array(all), () => new Uint8Array()));
  }
  const steps = reading(rest, caches);
  for (let since = performance.now(), step = steps.next(); ; step = steps.next()) {
    if (step.done) { known.set(regions, step.value); return; }
    if (performance.now() - since < SLICE) continue;
    await new Promise((resolve) => { setTimeout(resolve); });
    since = performance.now();
  }
}
const SLICE = 12;                          // milliseconds, after which others have their turn

export function readGeography(xml: string): Geography {
  const { rest, contents } = without('binary', inText(xml)), steps = reading(rest, contents.map(unpack));
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

function unpack(data: string): Uint8Array {
  try {
    return inflate(ended(fromBase64(data)));
  } catch {
    return new Uint8Array();               // the chart is drawn without its map
  }
}

const END = [1, 0, 0, 255, 255];           // of deflated data, which Excel leaves out

function ended(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(bytes.length + END.length);
  all.set(bytes);
  all.set(END, bytes.length);
  return all;
}

// ---- what is in it ----

interface Source<T> {
  find(word: string, from: number): number;
  part(from: number, to?: number): T;
  read(part: T): string;
}
const inText = (text: string): Source<string> => ({ find: (word, from) => text.indexOf(word, from), part: (from, to) => text.slice(from, to), read: (part) => part });
const inBytes = (data: Uint8Array): Source<Uint8Array> => ({ find: (word, from) => placeOf(word, data, from), part: (from, to) => data.subarray(from, to), read: (part) => new TextDecoder().decode(part) });

// XML without what is in the elements of this name: there it has the number of its place in the list.
function without<T>(name: string, { find, part, read }: Source<T>): { readonly rest: string; readonly contents: readonly T[] } {
  const contents: T[] = [], start = `<cx:${name}>`, end = `</cx:${name}>`;
  let rest = '', at = 0;
  for (;;) {
    const from = find(start, at) + start.length, to = find(end, from);
    if (from < start.length || to < 0) return { rest: rest + read(part(at)), contents };
    rest += `${read(part(at, from))}${contents.length}`;
    contents.push(part(from, to));
    at = to;
  }
}

function placeOf(word: string, data: Uint8Array, from: number): number {
  const first = word.charCodeAt(0);
  for (let at = from; (at = data.indexOf(first, at)) >= 0; at++) {
    let same = 1;
    while (same < word.length && data[at + same] === word.charCodeAt(same)) same++;
    if (same === word.length) return at;
  }
  return -1;
}

// It can be left after each outline, and gone on with later.
function* reading(xml: string, caches: readonly Uint8Array[]): Generator<undefined, Geography> {
  const said = parseXml(xml), projection = attribute(said, 'projectionType'), attribution = attribute(said, 'attribution');
  const outlines = new Map<string, Outline>(), names = new Map<string, string>(), found = new Map<string, string>(), owners = new Set<string>();
  for (const data of caches) {
    const { rest, contents } = without('geoPolygons', inBytes(data)), cache = treeOf(rest);
    yield;
    for (const result of results(cache, 'geoDataEntityQuery')) {
      const region = child(result, 'cx:geoData'), id = attribute(region, 'entityId'), polygons = contents[Number(textContent(child(region, 'cx:geoPolygons')) || NaN)];
      if (id === undefined) continue;
      names.set(id, attribute(region, 'entityName') ?? '');
      const [west = NaN, south = NaN, east = NaN, north = NaN] = SIDES.map((side) => Number(attribute(region, side) ?? NaN));
      if (polygons) outlines.set(id, { polygons, ...(west <= east && south <= north && { bounds: [west, south, east, north] }) });
      for (const owner of elements(child(region, 'cx:copyrights'), 'cx:copyright')) owners.add(textContent(owner));
    }
    const at = new Map([...results(cache, 'geoDataPointToEntityQuery')].map((result) => [pointOf(child(result, 'cx:geoDataPointQuery')), attribute(child(result, 'cx:geoDataPointToEntityQuery'), 'entityId')]));
    for (const result of results(cache, 'geoLocationQuery')) {
      const query = child(result, 'cx:geoLocationQuery'), id = at.get(pointOf(child(result, 'cx:geoLocations', 'cx:geoLocation')));
      const name = query && LEVELS.map((level) => attribute(query, level)).find((value) => value !== undefined);
      if (name !== undefined && id !== undefined) found.set(name, id);
    }
  }
  for (const [id, name] of names) if (!found.has(name)) found.set(name, id);

  const bounds = around([...outlines.values()].map((outline) => outline.bounds ?? boundsOf([...ringsOf(outline.polygons)]))), [west, south, east, north] = bounds;
  const project = projectionOf(projection, bounds), least = Math.max(east - west, north - south) * FINEST, regions: Region[] = [];
  for (const [id, outline] of outlines) {
    const rings: Ring[] = [];
    for (const ring of ringsOf(outline.polygons, least, project)) { rings.push(ring); yield; }
    regions.push({ id, rings });
  }
  const [x, y, right, bottom] = around(regions.map(({ rings }) => boundsOf(rings)));
  return { ...(attribution && { attribution }), owners: [...owners].sort(), found, regions, x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}
const SIDES = ['west', 'south', 'east', 'north'];
const FINEST = 1 / 16384;                  // of a map: an eighth of a point where it is two thousand wide

function treeOf(xml: string): XmlElement | undefined {
  try { return xml ? parseXml(xml) : undefined; } catch { return undefined; }
}

const LEVELS = ['postalCode', 'adminDistrict2', 'adminDistrict', 'countryRegion', 'address']; // of a query for a place, the narrowest first
const results = (cache: XmlElement | undefined, query: string): Iterable<XmlElement> => elements(child(cache, `cx:${query}Results`), `cx:${query}Result`);
const pointOf = (element: XmlElement | undefined): string => `${attribute(element, 'latitude')} ${attribute(element, 'longitude')}`;

// ---- outlines ----

interface Outline { readonly polygons: Uint8Array; readonly bounds?: Bounds } // of a region, as it is in the file

type Bounds = readonly [west: number, south: number, east: number, north: number];

const LETTERS = new Uint8Array(256).fill(255), MORE = 32, END_OF_RING = 64, UNIT = 1e-5;
[...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'].forEach((letter, i) => { LETTERS[letter.charCodeAt(0)] = i; });
const COMMA = ','.charCodeAt(0);

// Each polygon says pcaRings="1,ring,ring…". A ring is a list of steps from point to point. Both parts of a step are made positive
// (0, -1, 1, -2… become 0, 1, 2, 3…) and paired into one number, which is written five bits at a time, the last ones first; MORE is
// added to all but a number's last letter. Points that are less than `least` degrees from the one before are left out.
export function* ringsOf(polygons: Uint8Array, least = 0, project: Projection = (longitude, latitude) => [longitude, latitude]): Generator<Ring> {
  for (let at = 0; (at = placeOf('pcaRings="', polygons, at)) >= 0; ) {
    at = polygons.indexOf(COMMA, at);
    while (at >= 0 && polygons[at] === COMMA) {
      const places: number[] = [];
      let x = 0, y = 0, number = 0, scale = 1, lastX = Infinity, lastY = Infinity, near = 0;
      for (let value; (value = LETTERS[polygons[++at] ?? 0]!) < END_OF_RING; ) {
        number += (value & (MORE - 1)) * scale;
        scale *= MORE;
        if (value >= MORE) continue;
        const diagonal = Math.floor((Math.sqrt(8 * number + 5) - 1) / 2), down = number - (diagonal * (diagonal + 1)) / 2;
        x += signed(diagonal - down);
        y += signed(down);
        number = 0;
        scale = 1;
        if (Math.abs(x - lastX) < near && Math.abs(y - lastY) < near) continue;
        if (!places.length) near = (least / UNIT) * Math.cos(y * UNIT * RADIANS); // the farther from the equator, the larger it will be
        places.push(...project(x * UNIT, y * UNIT));
        lastX = x;
        lastY = y;
      }
      if (places.length >= 6) yield Float64Array.from(places);
    }
  }
}

const signed = (value: number): number => (value >> 1) ^ -(value & 1);

const boundsOf = (rings: readonly Ring[]): Bounds => around(rings.map((ring): Bounds => {
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < ring.length; i += 2) {
    west = Math.min(west, ring[i]!); east = Math.max(east, ring[i]!);
    south = Math.min(south, ring[i + 1]!); north = Math.max(north, ring[i + 1]!);
  }
  return [west, south, east, north];
}));

const around = (all: readonly Bounds[]): Bounds => all.reduce<Bounds>(([west, south, east, north], one) =>
  [Math.min(west, one[0]), Math.min(south, one[1]), Math.max(east, one[2]), Math.max(north, one[3])], [Infinity, Infinity, -Infinity, -Infinity]);

// ---- projections ----

type Projection = (longitude: number, latitude: number) => readonly [x: number, y: number]; // in degrees at the equator, y downwards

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
