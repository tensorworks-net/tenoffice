// Plays EMF+ recordings, [MS-EMFPLUS]: what GDI+ writes into the comments of an EMF file. Drawing here needs no selecting:
// each record names its pen or brush, from a table of objects that other records fill. Coordinates go through a world and
// a page transform to device units.
import { concat } from '../package/bytes.ts';
import { IDENTITY, multiply, rotation, solid, translation, type Matrix, type Paint, type PathCommand, type PathData, type Stroke } from '../paint/scene.ts';
import { arcPath, ellipseIn, ellipsePath, lineFirst } from './arcs.ts';
import { EVERYTHING, exclude, intersect, intersectAll, isNothing, NOTHING, remainder, symmetricDifference, transformClip, transformPath, union, type Clip, type ClipPath } from './clip.ts';
import { isEmf, readEmfHeader } from './emf-header.ts';
import { alternativeText, playEmf } from './emf.ts';
import { brushPaint } from './emfplus-brush.ts';
import { commandsInCaps, lineEnds } from './emfplus-caps.ts';
import {
  color, matrix, pointF, points, polygon, readObject, rectanglePath, rectF, utf16,
  type Point, type PlusBrush, type PlusImage, type PlusObject, type PlusPen, type PlusRegion, type RectF,
} from './emfplus-objects.ts';
import { drawDriverString, drawString } from './emfplus-text.ts';
import type { Target } from './gdi.ts';
import { Reader } from './reader.ts';
import { UNIT, type RawPicture, type Recorder } from './recorder.ts';
import { readWmfHeader } from './wmf-header.ts';
import { playWmf } from './wmf.ts';

interface State {
  base: Matrix;                            // page units to points: the device's, and those of the containers around
  world: Matrix;
  page: number;                            // device units for a page unit
  scale: number;                           // the part of that which is not the size of the unit
  outer: Clip;                             // the containers'
  clip: Clip;
}

const OBJECT = 0x4008, HEADER = 0x4001, GET_DC = 0x4004;
const MOST_DEPTH = 3;
const CONTINUES = 0x8000, IS_COLOR = 0x8000, COMPRESSED = 0x4000, RELATIVE = 0x800, CLOSED = 0x2000, WINDING = 0x2000, APPEND = 0x2000;

export class PlusPlayer {
  leavesToGdi = false;                     // whether the EMF records that follow are part of the picture
  readonly target: Target;
  state: State;
  readonly #objects = new Map<number, PlusObject>();
  readonly #saved = new Map<number, State>();
  readonly #played = new WeakMap<PlusImage, RawPicture>(); // the metafiles in this one
  #following: Uint8Array | undefined;
  #dpi: Point = [96, 96];
  #parts: Uint8Array[] = [];               // of an object that is spread over records
  #collected = 0;                          // their length

  constructor(target: Target) {
    this.target = target;
    this.state = { base: target.device, world: IDENTITY, page: 1, scale: 1, outer: EVERYTHING, clip: EVERYTHING };
  }

  // The records in a comment.
  play(reader: Reader): void {
    this.leavesToGdi = false;
    this.#following = reader.data.subarray(reader.end);
    while (reader.left >= 12) {
      const type = reader.u16(), flags = reader.u16(), size = reader.u32(), length = reader.u32();
      const body = reader.sub(Math.min(length, reader.left));
      reader.skip(Math.min(Math.max(0, size - 12 - length), reader.left));
      try {
        if (type === OBJECT) this.#define(flags, body);
        else if (type === HEADER) this.#dpi = [body.skip(8).u32() || 96, body.u32() || 96];
        else RECORDS[type]?.(this, body, flags);
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
      }
      this.leavesToGdi = type === GET_DC;
    }
  }

  #define(flags: number, reader: Reader): void {
    if (flags & CONTINUES) {
      const total = reader.u32();
      this.#collected += reader.left;
      this.#parts.push(reader.bytes(reader.left));
      if (this.#collected < total) return;
    } else if (this.#parts.length) this.#parts.push(reader.bytes(reader.left));
    const whole = this.#parts.length ? new Reader(concat(this.#parts)) : reader;
    this.#parts = [];
    this.#collected = 0;
    this.#objects.delete(flags & 255);
    const object = readObject((flags >> 8) & 127, whole);
    if (object) this.#objects.set(flags & 255, object);
  }

  object<T extends PlusObject['type']>(index: number, ...types: T[]): Extract<PlusObject, { type: T }> {
    const found = this.#objects.get(index & 255);
    if (!found || !(types as string[]).includes(found.type)) throw new RangeError('No such object');
    return found as Extract<PlusObject, { type: T }>;
  }

  // The one with that number, if it is of that type: for what may be left out.
  find<T extends PlusObject['type']>(index: number, type: T): Extract<PlusObject, { type: T }> | undefined {
    const found = this.#objects.get(index);
    return found?.type === type ? (found as Extract<PlusObject, { type: T }>) : undefined;
  }

  // World units to points.
  get matrix(): Matrix {
    const { base, page, world } = this.state;
    return multiply(base, multiply([page, 0, 0, page, 0, 0], world));
  }

  get clip(): Clip {
    const { outer, clip } = this.state;
    return outer.length ? intersectAll(outer, clip) : clip;
  }

  // How many device units one of these is. The world's own are what they are.
  unit(unit: number): number {
    const dpi = this.#dpi[0], INCHES: Readonly<Record<number, number>> = { 3: 1 / 72, 4: 1, 5: 1 / 300, 6: 1 / 25.4 };
    return INCHES[unit] ? INCHES[unit] * dpi : 1;
  }

  // ---- state ----

  save(index: number): void {
    this.#saved.set(index, { ...this.state });
  }

  restore(index: number): void {
    this.state = { ...(this.#saved.get(index) ?? this.state) };
  }

  // A place with transforms of its own, which start afresh inside of the present ones.
  enter(index: number, inner: Matrix = IDENTITY): void {
    this.save(index);
    this.state = { base: multiply(this.matrix, inner), world: IDENTITY, page: 1, scale: 1, outer: this.clip, clip: EVERYTHING };
  }

  transform(change: Matrix, append: boolean): void {
    this.state.world = append ? multiply(change, this.state.world) : multiply(this.state.world, change);
  }

  clipTo(mode: number, region: PlusRegion): void {
    this.state.clip = combine(mode, this.state.clip, clipOf(region, this.matrix, this.target.recorder), this.target.recorder);
  }

  // ---- drawing, in world units ----

  brush(flags: number, reader: Reader): PlusBrush {
    return flags & IS_COLOR ? { type: 'solid', color: color(reader) } : this.object(reader.u32(), 'solid', 'hatch', 'texture', 'linear', 'path');
  }

  fill(path: PathData, brush: PlusBrush, rule: ClipPath['rule'] = 'evenodd'): void {
    if (!path.length) return;
    this.target.recorder.spendPath(path.length);
    const shape = transformPath(path, this.matrix), fill = brushPaint(brush, this.matrix, shape, this.target.recorder);
    if (fill) this.target.recorder.add({ type: 'path', path: shape, fill, rule }, this.clip);
  }

  fillRegion(region: PlusRegion, brush: PlusBrush): void {
    const { width, height, recorder } = this.target;
    const parts = clipOf(region, this.matrix, recorder), shape = parts.at(-1) ?? { path: rectanglePath([0, 0, width, height]), rule: 'nonzero' as const };
    const fill = !isNothing(parts) && brushPaint(brush, this.matrix, shape.path, recorder);
    if (fill) recorder.add({ type: 'path', ...shape, fill }, [...this.clip, ...parts.slice(0, -1)]);
  }

  draw(path: PathData, pen: PlusPen): void {
    if (!path.length) return;
    const { recorder } = this.target;
    recorder.spendPath(path.length + (pen.dash?.length ?? 0) + commandsInCaps(pen) * path.filter(([kind]) => kind === 'M').length);
    const matrix = this.matrix, [a, b, c, d] = pen.unit === 0 ? matrix : this.state.base;
    const scale = Math.sqrt(Math.abs(a * d - b * c)), [across, , , down] = this.target.device, exact = pen.width * this.unit(pen.unit) * scale;
    const width = exact < 0.99 * Math.sqrt(Math.abs(across * down)) ? 0 : exact; // thinner than a pixel: one wide, at any size
    const shape = transformPath(path, matrix), paint = brushPaint(pen.brush, matrix, shape, recorder);
    if (!paint) return;
    const { path: line, ends } = lineEnds(shape, pen, width || 0.75 * scale);
    recorder.add({ type: 'path', path: line, stroke: strokeOf(pen, paint, width) }, this.clip);
    for (const { path, filled } of ends) recorder.add({ type: 'path', path, ...(filled ? { fill: paint } : { stroke: { paint, width, join: 'miter' } }) }, this.clip);
  }

  // `place` puts the unit square where the part of the picture goes that `source` is, in the picture's pixels.
  image(image: PlusImage, source: RectF, place: Matrix): void {
    if (!source[2] || !source[3]) return;
    const { recorder, fonts, depth } = this.target;
    const [left, top, across, down] = image.type === 'image' ? [0, 0, image.width, image.height] : edges(image.data) ?? source;
    const crop = { x: (source[0] - left) / across, y: (source[1] - top) / down, width: source[2] / across, height: source[3] / down };
    // Metafiles are one unit larger to some than to others.
    const off = Math.abs(crop.x) + Math.abs(crop.y) + Math.abs(crop.width - 1) + Math.abs(crop.height - 1), whole = off < (image.type === 'image' ? 0.001 : 0.05);
    if (image.type === 'image') return recorder.image(image.picture, place, this.clip, whole ? {} : { crop });
    if (depth === MOST_DEPTH) return;      // a picture in a picture in a picture…
    const following = this.#following;
    this.#following = undefined;           // look at each run of EMF records at most once
    const picture = this.#played.get(image) ?? (isEmf(image.data) ? playEmf(image.data, fonts, depth + 1)
      : playWmf(image.data, fonts, depth + 1, following && alternativeText(following)));
    const { x, y, width, height } = whole ? UNIT : crop;
    this.#played.set(image, picture);
    recorder.include(picture, multiply(place, [1 / width / picture.width, 0, 0, 1 / height / picture.height, -x / width, -y / height]), this.clip, whole ? UNIT : crop);
  }
}

// Of a metafile, in the units that parts of it are given in.
function edges(data: Uint8Array): RectF | undefined {
  if (isEmf(data)) {
    const { width, height, device: [across, , , down, x, y] } = readEmfHeader(data);
    return [-x / across, -y / down, width / across, height / down];
  }
  const header = readWmfHeader(data);
  return header && [...header.origin, ...header.extent];
}

const CAPS = ['butt', 'square', 'round'] as const, JOINS = ['miter', 'bevel', 'round', 'miter'] as const;

function strokeOf(pen: PlusPen, paint: Paint, width: number): Stroke {
  const cap = pen.dash ? pen.dashCap : pen.start === pen.end || typeof pen.end !== 'number' ? pen.start : pen.end;
  const unit = width || 0.75;
  return {
    paint,
    width,
    cap: (typeof cap === 'number' && CAPS[cap]) || 'butt',
    join: JOINS[pen.join] ?? 'miter',
    miterLimit: pen.miterLimit,
    ...(pen.dash && { dash: pen.dash.map((length) => length * unit), dashOffset: pen.dashOffset * unit }),
  };
}

// ---- clipping ----

function combine(mode: number, clip: Clip, added: Clip, recorder: Recorder): Clip {
  const REPLACE = 0, INTERSECT = 1, UNION = 2, XOR = 3, EXCLUDE = 4;
  if (mode === REPLACE) return added;
  if (mode === INTERSECT) return intersectAll(clip, added);
  recorder.spendPath([...clip, ...added].reduce((sum, { path }) => sum + path.length, 0));
  const [first] = added;                   // regions within regions are more than one can be exact about
  if (!first) return mode === UNION ? EVERYTHING : mode === EXCLUDE ? NOTHING : clip;
  if (mode === UNION) return clip.length ? union(clip, first) : EVERYTHING;
  return mode === XOR ? symmetricDifference(clip, first) : mode === EXCLUDE ? exclude(clip, first) : remainder(clip, first);
}

function clipOf(region: PlusRegion, matrix: Matrix, recorder: Recorder): Clip {
  if (region.type === 'inside') recorder.spendPath(region.path.length);
  switch (region.type) {
    case 'everything': return EVERYTHING;
    case 'nothing': return NOTHING;
    case 'inside': return intersect(EVERYTHING, { path: transformPath(region.path, matrix), rule: 'evenodd' });
    case 'combined': return combine(region.mode, clipOf(region.left, matrix, recorder), clipOf(region.right, matrix, recorder), recorder);
  }
}

// ---- curves ----

// Through all the points, as GDI+ rounds them: at each one the curve goes in the direction of its neighbors.
function spline(points: readonly Point[], tension: number, closed: boolean): PathCommand[] {
  const count = points.length;
  if (count < 2) return [];
  const at = (i: number): Point => (closed ? points[(i + count) % count]! : points[Math.max(0, Math.min(count - 1, i))]!);
  const reach = (i: number): Point => [((at(i + 1)[0] - at(i - 1)[0]) * tension) / 3, ((at(i + 1)[1] - at(i - 1)[1]) * tension) / 3];
  const path: PathCommand[] = [['M', ...at(0)]];
  for (let i = 0; i < (closed ? count : count - 1); i++) {
    const from = at(i), to = at(i + 1), out = reach(i), into = reach(i + 1);
    path.push(['C', from[0] + out[0], from[1] + out[1], to[0] - into[0], to[1] - into[1], ...to]);
  }
  return closed ? [...path, ['Z']] : path;
}

const pie = (rect: RectF, start: number, sweep: number): PathCommand[] => {
  const ellipse = inside(rect);
  return [['M', ellipse.x, ellipse.y], ...lineFirst(arcOf(rect, start, sweep)), ['Z']];
};
const inside = ([x, y, width, height]: RectF) => ellipseIn(x, y, x + width, y + height);

// Its angles are those one sees, not the circle's.
function arcOf(rect: RectF, start: number, sweep: number): PathCommand[] {
  const ellipse = inside(rect), degrees = Math.PI / 180;
  const parameter = (angle: number): number => {
    const seen = Math.atan2(Math.sin(angle * degrees) * ellipse.rx, Math.cos(angle * degrees) * ellipse.ry) / degrees;
    return seen + 360 * Math.round((angle - seen) / 360);
  };
  const from = parameter(start);
  return arcPath(ellipse, from, Math.abs(sweep) >= 360 ? sweep : parameter(start + sweep) - from);
}

// ---- the records ----

type Play = (player: PlusPlayer, reader: Reader, flags: number) => void;

const rects = (reader: Reader, count: number, flags: number): RectF[] =>
  reader.list(count, flags & COMPRESSED ? 8 : 16, () => rect(reader, flags));
const rect = (reader: Reader, flags: number): RectF => (flags & COMPRESSED ? [reader.i16(), reader.i16(), reader.i16(), reader.i16()] : rectF(reader));
const places = (reader: Reader, flags: number, count = reader.u32()): Point[] => points(reader, count, (flags & COMPRESSED) !== 0, (flags & RELATIVE) !== 0);
const line = (points: readonly Point[]): PathCommand[] => points.map(([x, y], i) => [i ? 'L' : 'M', x, y]);

const RECORDS: Readonly<Record<number, Play>> = {
  0x4009: (player, reader) => {
    const { target, clip } = player;       // Clear: all there is, in one color
    target.recorder.add({ type: 'path', path: rectanglePath([0, 0, target.width, target.height]), fill: solid(color(reader)) }, clip);
  },
  0x400a: (player, reader, flags) => {
    const brush = player.brush(flags, reader);
    for (const rect of rects(reader, reader.u32(), flags)) player.fill(rectanglePath(rect), brush);
  },
  0x400b: (player, reader, flags) => {
    const pen = player.object(flags, 'pen');
    for (const rect of rects(reader, reader.u32(), flags)) player.draw(rectanglePath(rect), pen);
  },
  0x400c: (player, reader, flags) => {
    const brush = player.brush(flags, reader);
    player.fill(polygon(places(reader, flags)), brush);
  },
  0x400d: (player, reader, flags) => {
    const corners = places(reader, flags);
    player.draw(flags & CLOSED ? polygon(corners) : line(corners), player.object(flags, 'pen'));
  },
  0x400e: (player, reader, flags) => {
    const brush = player.brush(flags, reader);
    player.fill(ellipsePath(inside(rect(reader, flags))), brush);
  },
  0x400f: (player, reader, flags) => player.draw(ellipsePath(inside(rect(reader, flags))), player.object(flags, 'pen')),
  0x4010: (player, reader, flags) => {
    const brush = player.brush(flags, reader), start = reader.f32(), sweep = reader.f32();
    player.fill(pie(rect(reader, flags), start, sweep), brush);
  },
  0x4011: (player, reader, flags) => {
    const start = reader.f32(), sweep = reader.f32();
    player.draw(pie(rect(reader, flags), start, sweep), player.object(flags, 'pen'));
  },
  0x4012: (player, reader, flags) => {
    const start = reader.f32(), sweep = reader.f32();
    player.draw(arcOf(rect(reader, flags), start, sweep), player.object(flags, 'pen'));
  },
  0x4013: (player, reader, flags) => {
    player.fillRegion(player.object(flags, 'inside', 'combined', 'everything', 'nothing'), player.brush(flags, reader));
  },
  0x4014: (player, reader, flags) => player.fill(player.object(flags, 'outline').path, player.brush(flags, reader)),
  0x4015: (player, reader, flags) => player.draw(player.object(flags, 'outline').path, player.object(reader.u32(), 'pen')),
  0x4016: (player, reader, flags) => {
    const brush = player.brush(flags, reader), tension = reader.f32();
    player.fill(spline(places(reader, flags), tension, true), brush, flags & WINDING ? 'nonzero' : 'evenodd');
  },
  0x4017: (player, reader, flags) => {
    const tension = reader.f32();
    player.draw(spline(places(reader, flags), tension, true), player.object(flags, 'pen'));
  },
  0x4018: (player, reader, flags) => {
    const tension = reader.f32(), first = reader.u32(), segments = reader.u32();
    const path = spline(places(reader, flags), tension, false).slice(first, first + segments + 1);
    const [start, ...rest] = path;
    if (start) player.draw([['M', ...(start.slice(-2) as unknown as Point)], ...rest], player.object(flags, 'pen'));
  },
  0x4019: (player, reader, flags) => {
    const [first, ...rest] = places(reader, flags);
    const curves = Array.from({ length: Math.floor(rest.length / 3) }, (_, i): PathCommand => ['C', ...rest[3 * i]!, ...rest[3 * i + 1]!, ...rest[3 * i + 2]!]);
    if (first) player.draw([['M', ...first], ...curves], player.object(flags, 'pen'));
  },
  0x401a: (player, reader, flags) => {
    const source = rectF(reader.skip(8)), [x, y, width, height] = rect(reader, flags);
    player.image(player.object(flags, 'image', 'metafile'), source, multiply(player.matrix, [width, 0, 0, height, x, y]));
  },
  0x401b: (player, reader, flags) => {
    const source = rectF(reader.skip(8)), [a, b, c] = places(reader, flags);
    if (!a || !b || !c) return;
    player.image(player.object(flags, 'image', 'metafile'), source, multiply(player.matrix, [b[0] - a[0], b[1] - a[1], c[0] - a[0], c[1] - a[1], ...a]));
  },
  0x401c: (player, reader, flags) => {
    const font = player.object(flags, 'font'), brush = player.brush(flags, reader), format = reader.u32(), length = reader.u32(), box = rectF(reader);
    drawString(player, utf16(reader, length), font, brush, box, player.find(format, 'format'));
  },
  0x4036: (player, reader, flags) => {
    const font = player.object(flags, 'font'), brush = player.brush(flags, reader), options = reader.u32(), turned = reader.u32() !== 0, count = reader.u32();
    const glyphs = utf16(reader, count), at = reader.list(count, 8, pointF);
    drawDriverString(player, glyphs, font, brush, options, at, turned ? matrix(reader) : IDENTITY);
  },

  0x4025: (player, reader) => player.save(reader.u32()),
  0x4026: (player, reader) => player.restore(reader.u32()),
  0x4027: (player, reader, flags) => {
    const [x, y, width, height] = rectF(reader), [fromX, fromY, fromWidth, fromHeight] = rectF(reader), index = reader.u32();
    const unit = player.unit(flags & 255), across = width / (fromWidth * unit || 1), down = height / (fromHeight * unit || 1);
    player.enter(index, [across, 0, 0, down, x - fromX * unit * across, y - fromY * unit * down]);
    Object.assign(player.state, { page: unit, scale: 1 });
  },
  0x4028: (player, reader) => player.enter(reader.u32()),
  0x4029: (player, reader) => player.restore(reader.u32()),
  0x402a: ({ state }, reader) => { state.world = matrix(reader); },
  0x402b: ({ state }) => { state.world = IDENTITY; },
  0x402c: (player, reader, flags) => player.transform(matrix(reader), (flags & APPEND) !== 0),
  0x402d: (player, reader, flags) => player.transform(translation(...pointF(reader)), (flags & APPEND) !== 0),
  0x402e: (player, reader, flags) => player.transform([reader.f32(), 0, 0, reader.f32(), 0, 0], (flags & APPEND) !== 0),
  0x402f: (player, reader, flags) => player.transform(rotation(reader.f32()), (flags & APPEND) !== 0),
  0x4030: (player, reader, flags) => {
    const scale = reader.f32();
    Object.assign(player.state, { page: scale * player.unit(flags & 255), scale });
  },

  0x4031: ({ state }) => { state.clip = EVERYTHING; },
  0x4032: (player, reader, flags) => player.clipTo((flags >> 8) & 15, { type: 'inside', path: rectanglePath(rectF(reader)) }),
  0x4033: (player, _, flags) => player.clipTo((flags >> 8) & 15, { type: 'inside', path: player.object(flags, 'outline').path }),
  0x4034: (player, _, flags) => player.clipTo((flags >> 8) & 15, player.object(flags, 'inside', 'combined', 'everything', 'nothing')),
  0x4035: (player, reader) => {
    const [a, b, c, d] = player.matrix, [x, y] = pointF(reader);
    player.state.clip = transformClip(player.state.clip, translation(a * x + c * y, b * x + d * y));
  },
};
