// Making font files with only some of the glyphs. The glyphs keep their numbers and the others become empty, which
// takes little room and lets everything that names glyphs stay as it is.
import type { PathData } from '../paint/scene.ts';
import { ON_CURVE, type Point } from './glyf.ts';
import type { Sfnt } from './sfnt.ts';
import { viewOf, writeSfnt } from './sfnt.ts';

// as they are; 'head', 'hhea', 'hmtx', 'maxp', 'loca', 'glyf' are made
const KEPT_TABLES = ['OS/2', 'cvt ', 'fpgm', 'gasp', 'prep'];

export interface KeptGlyph {
  readonly data: Uint8Array;
  readonly advance: number;
  readonly bearing?: number;               // absent: where its outline begins
}

export function subsetTrueType(sfnt: Sfnt, glyphs: ReadonlyMap<number, KeptGlyph>): Uint8Array<ArrayBuffer> {
  const count = Math.max(...glyphs.keys()) + 1, offsets = new Uint8Array(4 * (count + 1)), places = viewOf(offsets);
  const hmtx = new Uint8Array(4 * count), widths = viewOf(hmtx);
  const parts: Uint8Array[] = [];
  let length = 0;
  for (let glyph = 0; glyph < count; glyph++) {
    places.setUint32(4 * glyph, length);
    const kept = glyphs.get(glyph);
    if (!kept) continue;                                      // zeros take no room when they are packed
    const { data, advance, bearing = data.length >= 10 ? viewOf(data).getInt16(2) : 0 } = kept;
    parts.push(data);
    length += (data.length + 3) & ~3;
    widths.setUint16(4 * glyph, Math.round(advance));
    widths.setInt16(4 * glyph + 2, bearing);
  }
  places.setUint32(4 * count, length);
  const glyf = new Uint8Array(length || 1);
  let at = 0;
  for (const part of parts) { glyf.set(part, at); at += (part.length + 3) & ~3; }

  const copy = (tag: string): Uint8Array => sfnt.table(tag)?.slice() ?? new Uint8Array();
  const head = copy('head'), maxp = copy('maxp'), hhea = copy('hhea');
  viewOf(head).setInt16(50, 1);                               // long offsets
  viewOf(hhea).setUint16(34, count);                          // each has a width of its own
  viewOf(maxp).setUint16(4, count);
  if (maxp.length >= 32) for (const { data } of glyphs.values()) allow(viewOf(maxp), data);

  const tables = new Map<string, Uint8Array>([
    ['glyf', glyf], ['head', head], ['hhea', hhea], ['hmtx', hmtx], ['loca', offsets], ['maxp', maxp],
  ]);
  for (const tag of KEPT_TABLES) if (sfnt.has(tag)) tables.set(tag, sfnt.table(tag)!);
  return writeSfnt(tables);
}

// 'maxp' says how many points and contours a glyph has at most, which a new one may exceed.
function allow(maxp: DataView, data: Uint8Array): void {
  const view = viewOf(data), contours = data.length >= 10 ? view.getInt16(0) : 0;
  if (contours <= 0 || data.length < 10 + 2 * contours) return;
  maxp.setUint16(6, Math.max(maxp.getUint16(6), view.getUint16(8 + 2 * contours) + 1));
  maxp.setUint16(8, Math.max(maxp.getUint16(8), contours));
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
