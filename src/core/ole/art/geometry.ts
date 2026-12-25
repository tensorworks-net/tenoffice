// The outlines of shapes (MS-ODRAW 2.3.6): a type that is known, with adjustments, or vertices and formulas of its own.
import { customGeometry, type OldCommand, type OldFormula, type OldHandle, type OldOutline, type OldValue } from '../../drawing/geometry/old-geometry.ts';
import { readOldShape } from '../../drawing/geometry/old-shapes.ts';
import type { Geometry } from '../../drawing/model.ts';
import { ADJUSTMENTS, type ArtArray, type ArtProps } from './properties.ts';

export interface ArtGeometry { readonly geometry: Geometry; readonly upsideDown?: true }
interface Size { readonly width: number; readonly height: number }
type BoxedOutline = OldOutline & Required<Pick<OldOutline, 'box'>>;

export function readGeometry(type: number, props: ArtProps, size?: Size): ArtGeometry | undefined {
  if (props.pVertices?.count) {
    const outline = readOutline(type, props, size);
    if (outline.path.length) return { geometry: { custom: customGeometry(outline.box.width || outline.box.height ? outline : { ...outline, box: boxOf(outline) }) } };
  }
  const found = readOldShape(type, ADJUSTMENTS.map((name) => props[name]), size);
  return found ?? { geometry: { preset: 'rect' } };
}

// LibreOffice writes shapes whose coordinates have no size, not even one: they are as large as the points need.
function boxOf(outline: BoxedOutline): BoxedOutline['box'] {
  const far = [0, 0];
  for (const { width = 1, height = 1, commands } of customGeometry(outline).paths) {
    for (const [name, ...at] of commands) {
      if (name !== 'arcTo') at.forEach((value, i) => typeof value === 'number' && (far[i % 2] = Math.max(far[i % 2]!, value / (i % 2 ? height : width))));
    }
  }
  return { ...outline.box, width: Math.round(far[0]!), height: Math.round(far[1]!) };
}

function readOutline(type: number, props: ArtProps, size: Size | undefined): BoxedOutline {
  const { geoLeft = 0, geoTop = 0, geoRight = 21600, geoBottom = 21600, xLimo, yLimo } = props;
  const given = readPoints(props.pVertices, vertex), points = type === ARC ? fitting(given) : given, formulas = readFormulas(props.pGuides);
  const adjust = ADJUSTMENTS.map((name) => props[name]);
  while (adjust.length && adjust.at(-1) === undefined) adjust.pop();
  const limited = xLimo !== undefined || yLimo !== undefined;
  return {
    box: { x: geoLeft, y: geoTop, width: geoRight - geoLeft, height: geoBottom - geoTop },
    adjust, formulas,
    path: (!props.pSegmentInfo?.count && OWN_PATHS[type]?.(points)) || readPath(props, points),
    ...textRect(props.pInscribe),
    sites: readSites(props, points),
    handles: readHandles(props.pAdjustHandles),
    ...(limited && size && { limo: [xLimo ?? 0x7fffffff, yLimo ?? 0x7fffffff] as const, size }),
  };
}

// ---- arrays ----

// Numbers of an array, in twos or fours, as its elements are short or long.
function readNumbers(array: ArtArray | undefined, each: number): number[][] {
  if (!array || array.size % each) return [];
  const { data, count, size } = array, width = size / each, view = new DataView(data.buffer, data.byteOffset, data.length);
  if (width !== 2 && width !== 4) return [];
  return Array.from({ length: count }, (_, i) => Array.from({ length: each }, (_, k) => (width === 2 ? view.getInt16(i * size + k * 2, true) : view.getInt32(i * size + k * 4, true))));
}

type Point = readonly [x: OldValue, y: OldValue];
const readPoints = (array: ArtArray | undefined, value: (number: number, short: boolean) => OldValue): Point[] =>
  readNumbers(array, 2).map(([x, y]) => [value(x!, array!.size === 4), value(y!, array!.size === 4)]);

// Vertices are numbers, or refer to formulas.
const GUIDE = 0x80000000;
const vertex = (value: number, short: boolean): OldValue => (!short && value < 0 && value >>> 0 < GUIDE + 0x80 ? `@${(value >>> 0) - GUIDE}` : value);

const textRect = (array: ArtArray | undefined): Pick<OldOutline, 'textRect'> => {
  const [first] = readNumbers(array, 4);
  if (!first) return {};
  const [left, top, right, bottom] = first.map((value) => vertex(value, array!.size === 8));
  return { textRect: [left!, top!, right!, bottom!] };
};

// ---- the path ----

const LINES = 0, LINES_CLOSED = 1, CURVES = 2, CURVES_CLOSED = 3;
const LINE_TO = 0, CURVE_TO = 1, MOVE_TO = 2, CLOSE = 3, END = 4, ESCAPE = 5, CLIENT_ESCAPE = 6;

// What escapes are called in VML, and whether their count is of points (rather than of something else)
const ESCAPES: readonly (string | undefined)[] = [undefined, 'ae', 'al', 'at', 'ar', 'wa', 'wr', 'qx', 'qy', 'qb', 'nf', 'ns'];
const NO_FILL = 10, NO_LINE = 11;

function readPath({ shapePath = LINES_CLOSED, pSegmentInfo }: ArtProps, points: readonly Point[]): OldCommand[] {
  const segments = readNumbers(pSegmentInfo, 1).flat();
  if (!segments.length) return simplePath(shapePath, points);
  const commands: OldCommand[] = [];
  let at = 0;
  const take = (name: string, count: number): void => {
    const taken = points.slice(at, at + count);
    at += count;
    if (taken.length) commands.push([name, ...taken.flat()]);
  };
  for (const segment of segments) {
    const bits = segment & 0xffff, type = bits >> 13, count = bits & 0x1fff;
    if (type === LINE_TO) take('l', count || 1);
    else if (type === CURVE_TO) take('c', (count || 1) * 3);
    else if (type === MOVE_TO) take('m', count || 1);
    else if (type === CLOSE) commands.push(['x']);
    else if (type === END) commands.push(['e']);
    else if (type === ESCAPE || type === CLIENT_ESCAPE) {
      const escape = (bits >> 8) & 31, name = ESCAPES[escape];
      if (escape === NO_FILL || escape === NO_LINE) commands.push([name!]);
      else if (name) take(name, bits & 255);
      else if (escape > NO_LINE) at += bits & 255 && escape < 13 ? bits & 255 : 0; // colors and marks for editing have no points
    }
  }
  return commands;
}

// Shapes that say where their points are, but leave it to their type how these are joined: PowerPoint has arcs like that,
// drawn along four points, and filled down to their center by five more.
const ARC = 19;
const OWN_PATHS: Readonly<Record<number, (points: readonly Point[]) => OldCommand[] | undefined>> = {
  [ARC]: (points) => (points.length < 9 ? undefined : [
    ['wr', ...points.slice(0, 4).flat()], ['nf'], ['e'], ['wr', ...points.slice(4, 8).flat()], ['l', ...points[8]!], ['ns'], ['x'], ['e'],
  ]),
};

// The circle is 43200 wide, which as a short number with a sign is less than nothing: then none of them has a sign.
function fitting(points: readonly Point[]): readonly Point[] {
  const [first, second] = points, value = (each: OldValue): OldValue => (typeof each === 'number' && each < 0 ? each + 0x10000 : each);
  return first && second && (second[0] < first[0] || second[1] < first[1]) ? points.map(([x, y]) => [value(x), value(y)]) : points;
}

function simplePath(kind: number, points: readonly Point[]): OldCommand[] {
  const [first, ...rest] = points;
  if (!first || !rest.length) return [];
  const curved = kind === CURVES || kind === CURVES_CLOSED;
  return [
    ['m', ...first], [curved ? 'c' : 'l', ...(curved ? rest.slice(0, rest.length - (rest.length % 3)) : rest).flat()],
    ...(kind === LINES || kind === CURVES ? [] : [['x'] as const]), ['e'],
  ];
}

// ---- formulas ----

const OPERATIONS = ['sum', 'prod', 'mid', 'abs', 'min', 'max', 'if', 'mod', 'atan2', 'sin', 'cos', 'cosatan2', 'sinatan2', 'sqrt', 'sumangle', 'ellipse', 'tan'];
const OPERANDS: Readonly<Record<number, OldValue>> = {
  0x140: 'xcenter', 0x141: 'ycenter', 0x142: 'width', 0x143: 'height', 0x153: 'xlimo', 0x154: 'ylimo', 0x1fc: 'lineDrawn',
  0x4f7: 'pixelLineWidth', 0x4f8: 'pixelWidth', 0x4f9: 'pixelHeight', 0x4fc: 'emuWidth', 0x4fd: 'emuHeight', 0x4fe: 'emuWidth2', 0x4ff: 'emuHeight2',
};
const operand = (value: number): OldValue => (value >= 0x400 && value < 0x480 ? `@${value - 0x400}` : value >= 0x147 && value <= 0x14e ? `#${value - 0x147}` : OPERANDS[value] ?? 0);

function readFormulas(array: ArtArray | undefined): OldFormula[] {
  if (!array || array.size !== 8) return [];
  const view = new DataView(array.data.buffer, array.data.byteOffset, array.data.length);
  return Array.from({ length: array.count }, (_, i): OldFormula => {
    const word = view.getUint16(i * 8, true);
    const [a, b, c] = [1, 2, 3].map((k) => (word & (0x1000 << k) ? operand(view.getUint16(i * 8 + k * 2, true)) : view.getInt16(i * 8 + k * 2, true))) as [OldValue, OldValue, OldValue];
    return [OPERATIONS[word & 0x1fff] ?? 'val', a, b, c];
  });
}

// ---- handles and connections ----

const PLACES = ['topLeft', 'bottomRight', 'center'] as const;
const place = (value: number): OldValue => PLACES[value] ?? (value >= 0x100 && value < 0x108 ? `#${value - 0x100}` : value < 0x83 ? `@${value - 3}` : 0);
const POLAR = 0x08, PINNED = 0x20, PINNED_RADIUS = 0x2000, FORMULA = 0x80; // the last for the first limit, then for the other three and the center

function readHandles(array: ArtArray | undefined): OldHandle[] {
  if (!array || array.size !== 36) return [];
  const view = new DataView(array.data.buffer, array.data.byteOffset, array.data.length);
  return Array.from({ length: array.count }, (_, i) => {
    const [flags, x, y, ...rest] = Array.from({ length: 9 }, (_, k) => view.getInt32(i * 36 + k * 4, true)) as [number, number, number, ...number[]];
    const [left, right, top, bottom, centerX, centerY] = [...rest.slice(2), ...rest.slice(0, 2)].map((value, k): OldValue => (flags & (FORMULA << k) ? place(value) : value)) as [OldValue, OldValue, OldValue, OldValue, OldValue, OldValue];
    if (flags & POLAR) return { x: place(x), y: place(y), center: [centerX, centerY] as const, ...(flags & PINNED_RADIUS && { xRange: [left, right] as const }) };
    return { x: place(x), y: place(y), ...(flags & PINNED && { xRange: [left, right] as const, yRange: [top, bottom] as const }) };
  });
}

const NONE = 0, SEGMENTS = 1, CUSTOM = 2;

function readSites({ cxk = SEGMENTS, pConnectionSites, pConnectionSitesDir, geoLeft = 0, geoTop = 0, geoRight = 21600, geoBottom = 21600 }: ArtProps, points: readonly Point[]): NonNullable<OldOutline['sites']> {
  if (cxk === NONE) return [];
  const directions = readNumbers(pConnectionSitesDir, 1).flat();
  if (cxk === CUSTOM) return readPoints(pConnectionSites, vertex).map(([x, y], i) => ({ x, y, angle: Math.round((directions[i] ?? 0) / 65536) }));
  if (cxk === SEGMENTS) return points.length <= 64 ? points.map(([x, y]) => ({ x, y, angle: 0 })) : [];
  const middle: Point = [(geoLeft + geoRight) / 2, (geoTop + geoBottom) / 2];
  return [{ x: middle[0], y: geoTop, angle: 270 }, { x: geoLeft, y: middle[1], angle: 180 }, { x: middle[0], y: geoBottom, angle: 90 }, { x: geoRight, y: middle[1], angle: 0 }];
}
