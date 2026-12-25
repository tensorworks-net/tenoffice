// The outlines of TrueType glyphs: quadratic curves, and glyphs composed of others.
import type { PathCommand, PathData } from '../paint/scene.ts';
import { viewOf, type Sfnt } from './sfnt.ts';
import { readBearings } from './tables.ts';

export interface GlyphData {
  data(glyph: number): Uint8Array;         // empty for one that shows nothing
  outline(glyph: number): PathCommand[];   // in the units of the font, y upwards
}

const ON_CURVE = 1, SHORT_X = 2, SHORT_Y = 4, REPEAT = 8, SAME_X = 16, SAME_Y = 32;
const WORDS = 1, ARE_OFFSETS = 2, SCALE = 8, MORE = 32, TWO_SCALES = 64, MATRIX = 128;
// The most that a glyph may take: in a damaged font it can be made of itself.
const MAX_DEPTH = 8, MAX_POINTS = 400_000;

interface Point { readonly x: number; readonly y: number; readonly on: boolean }

export function readGlyphs(sfnt: Sfnt, count: number): GlyphData {
  const bearing = readBearings(sfnt);
  const glyf = sfnt.table('glyf') ?? new Uint8Array(), loca = sfnt.table('loca') ?? new Uint8Array(), head = sfnt.table('head');
  const long = head !== undefined && head.length >= 52 && viewOf(head).getInt16(50) === 1, offsets = viewOf(loca);
  const offset = (i: number): number =>
    (long ? (4 * i + 4 <= loca.length ? offsets.getUint32(4 * i) : 0) : 2 * i + 2 <= loca.length ? 2 * offsets.getUint16(2 * i)
    : 0);
  const data = (glyph: number): Uint8Array =>
    (glyph < 0 || glyph >= count ? new Uint8Array() : glyf.subarray(offset(glyph), Math.max(offset(glyph), offset(glyph + 1))));

  let left = 0;                              // points, and glyphs that others are made of

  function contours(glyph: number, depth: number): Point[][] {
    const bytes = data(glyph);
    if (--left < 0) throw new RangeError('A glyph of too many others');
    if (bytes.length < 10 || depth > MAX_DEPTH) return [];
    const view = viewOf(bytes), number = view.getInt16(0), found = number >= 0 ? simple(view, number) : composite(view, depth);
    for (const { length } of found) left -= length;
    return found;
  }

  function composite(view: DataView, depth: number): Point[][] {
    const result: Point[][] = [];
    for (let at = 10, more = true; more; ) {
      const flags = view.getUint16(at), glyph = view.getUint16(at + 2);
      at += 4;
      let dx: number, dy: number;
      if (flags & WORDS) { dx = view.getInt16(at); dy = view.getInt16(at + 2); at += 4; } else {
        dx = view.getInt8(at); dy = view.getInt8(at + 1); at += 2;
      }
      const fraction = (): number => { at += 2; return view.getInt16(at - 2) / 16384; };
      let a = 1, b = 0, c = 0, d = 1;
      if (flags & SCALE) a = d = fraction();
      else if (flags & TWO_SCALES) { a = fraction(); d = fraction(); } else if (flags & MATRIX) {
        a = fraction(); b = fraction(); c = fraction(); d = fraction();
      }
      const parts = contours(glyph, depth + 1);
      if (!(flags & ARE_OFFSETS)) {                          // two points that shall meet
        const to = result.flat()[dx & 0xffff], from = parts.flat()[dy & 0xffff];
        dx = to && from ? to.x - (a * from.x + c * from.y) : 0;
        dy = to && from ? to.y - (b * from.x + d * from.y) : 0;
      }
      for (const part of parts) result.push(part.map(({ x, y, on }) => ({ x: a * x + c * y + dx, y: b * x + d * y + dy, on })));
      more = (flags & MORE) !== 0;
    }
    return result;
  }

  return {
    data,
    outline(glyph) {
      try {
        const bytes = data(glyph), start = bearing(glyph), shift = bytes.length >= 10
          && start !== undefined ? start - viewOf(bytes).getInt16(2) : 0;
        left = MAX_POINTS;
        const points = contours(glyph, 0);
        return (shift ? points.map((contour) => contour.map((point) => ({ ...point, x: point.x + shift })))
          : points).flatMap(toPath);
      } catch (error) {
        if (error instanceof RangeError) return [];            // damaged: past the end of its data
        throw error;
      }
    },
  };
}

function simple(view: DataView, number: number): Point[][] {
  const ends = Array.from({ length: number }, (_, i) => view.getUint16(10 + 2 * i)), count = (ends.at(-1) ?? -1) + 1;
  if (ends.some((end, i) => end < (ends[i - 1] ?? 0))) throw new RangeError('A contour that ends before it begins');
  let at = 10 + 2 * number;
  at += 2 + view.getUint16(at);                               // the instructions
  const flags: number[] = [];
  while (flags.length < count) {
    const flag = view.getUint8(at++);
    flags.push(flag);
    if (flag & REPEAT) for (let times = view.getUint8(at++); times > 0; times--) flags.push(flag);
  }
  const coordinates = (short: number, same: number): number[] => {
    let value = 0;
    return flags.slice(0, count).map((flag) => {
      if (flag & short) value += flag & same ? view.getUint8(at++) : -view.getUint8(at++);
      else if (!(flag & same)) { value += view.getInt16(at); at += 2; }
      return value;
    });
  };
  const xs = coordinates(SHORT_X, SAME_X), ys = coordinates(SHORT_Y, SAME_Y);
  return ends.map((end, i) => {
    const points: Point[] = [];
    for (let j = i ? ends[i - 1]! + 1 : 0; j <= end; j++) points.push({ x: xs[j]!, y: ys[j]!, on: (flags[j]! & ON_CURVE) !== 0 });
    return points;
  });
}

// Between two points off the curve there is one on it, half way.
function toPath(points: Point[]): PathCommand[] {
  if (points.length < 2) return [];
  const middle = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, on: true });
  const first = points.findIndex(({ on }) => on);
  const ordered = first < 0 ? [middle(points.at(-1)!, points[0]!), ...points] : [...points.slice(first), ...points.slice(0, first)];
  const start = ordered[0]!, path: PathCommand[] = [['M', start.x, start.y]];
  for (let i = 1; i < ordered.length; i++) {
    const point = ordered[i]!;
    if (point.on) { path.push(['L', point.x, point.y]); continue; }
    const next = ordered[i + 1] ?? start, end = next.on ? next : middle(point, next);
    path.push(['Q', point.x, point.y, end.x, end.y]);
    if (next.on && i + 1 < ordered.length) i++;
  }
  path.push(['Z']);
  return path;
}

// The data of a glyph with this outline.
export function writeGlyph(path: PathData): Uint8Array {
  const points: Point[] = [], ends: number[] = [];
  let start = 0;
  const add = (x: number, y: number, on: boolean): void => { points.push({ x: Math.round(x), y: Math.round(y), on }); };
  const close = (): void => {
    const first = points[start], last = points.at(-1);
    if (points.length > start + 1 && last?.on && last.x === first!.x && last.y === first!.y) points.pop(); // it goes back there by itself
    if (points.length > start) ends.push(points.length - 1);
    start = points.length;
  };
  for (const command of path) {
    if (command[0] === 'M') close();
    if (command[0] === 'Q') add(command[1], command[2], false);
    if (command[0] !== 'Z') add(command.at(-2) as number, command.at(-1) as number, true);
  }
  close();
  if (!points.length) return new Uint8Array();
  const xs = points.map(({ x }) => x), ys = points.map(({ y }) => y), least = (values: number[], than = Math.min): number => values.reduce((a, b) => than(a, b));
  const words = [ends.length, least(xs), least(ys), least(xs, Math.max), least(ys, Math.max), ...ends, 0]; // 0: no instructions
  const data = new Uint8Array(2 * words.length + 5 * points.length), view = viewOf(data);
  words.forEach((word, i) => view.setInt16(2 * i, word));
  points.forEach(({ on }, i) => { data[2 * words.length + i] = on ? ON_CURVE : 0; });
  for (const [axis, values] of [xs, ys].entries()) {
    const at = 2 * words.length + points.length * (1 + 2 * axis);
    values.forEach((value, i) => view.setInt16(at + 2 * i, value - (values[i - 1] ?? 0)));
  }
  return data;
}

// The glyphs that composed glyphs are made of, which a subset has to keep too.
export function componentsOf(data: Uint8Array): number[] {
  if (data.length < 10 || viewOf(data).getInt16(0) >= 0) return [];
  const view = viewOf(data), glyphs: number[] = [];
  for (let at = 10, more = true; more && at + 4 <= data.length; ) {
    const flags = view.getUint16(at);
    glyphs.push(view.getUint16(at + 2));
    at += 4 + (flags & WORDS ? 4 : 2) + (flags & SCALE ? 2 : flags & TWO_SCALES ? 4 : flags & MATRIX ? 8 : 0);
    more = (flags & MORE) !== 0;
  }
  return glyphs;
}
