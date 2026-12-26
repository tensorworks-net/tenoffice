// What has been painted, as an enhanced metafile ([MS-EMF]): for pictures of kinds that Office does not know, such as those
// of StarOffice, which embedded objects in OpenDocument have.
import type { Rgba } from '../../color.ts';
import type { Media } from '../../document/document.ts';
import { entryOf } from '../../entries.ts';
import type { Fonts } from '../../fonts/fonts.ts';
import { toDisplayable } from '../../image/displayable.ts';
import { decodePng, isPng } from '../../image/png.ts';
import type { Picture } from '../../image/recorder.ts';
import {
  IDENTITY, lineOf, multiply, rectPath, transformPoint, type GradientPaint, type ImageItem, type Item, type Matrix, type Paint, type PathData, type Stroke, type TextItem,
} from '../../paint/scene.ts';
import { bytes, concat, utf16 } from '../records.ts';
import { hasPlace } from './blips.ts';

// The same pictures, of which those that have no place in the format are drawn anew, if that can be done.
export async function drawnMedia(media: Readonly<Record<string, Media>>, fonts: Fonts): Promise<Readonly<Record<string, Media>>> {
  const drawn: [string, Media][] = [];
  for (const [id, medium] of Object.entries(media)) {
    if (!medium.type.startsWith('image/') || hasPlace(medium)) continue;
    const shown = await toDisplayable(medium, fonts);
    if (shown && 'scene' in shown) drawn.push([id, { ...medium, type: 'image/x-emf', data: sceneEmf(shown, fonts) }]);
    else if (shown && hasPlace(shown)) drawn.push([id, { ...medium, ...shown }]);
  }
  return drawn.length ? { ...media, ...Object.fromEntries(drawn) } : media;
}

const R = {
  header: 1, bezierTo: 5, windowSize: 9, viewSize: 11, end: 14, mapMode: 17, backMode: 18, fillMode: 19, textAlign: 22, textColor: 24, moveTo: 27, save: 33, restore: 34, select: 37, brush: 39,
  drop: 40, lineTo: 54, beginPath: 59, endPath: 60, close: 61, fill: 62, fillAndStroke: 63, stroke: 64, clip: 67, pixels: 81, font: 82, text: 84, pen: 95,
} as const;
const INCH = 1440, UNIT = INCH / 72, SCREEN = [1920, 1080, 508, 286, 508000, 285750] as const, PIXELS = 96; // to an inch, as the size of this screen says
const ANISOTROPIC = 8, TRANSPARENT = 1, BASELINE = 24, WITHIN = 1, NO_BRUSH = 0x80000005, NO_PEN = 0x80000008, HANDLES = { brush: 1, pen: 2, font: 3 } as const;
const HEAD = 108, SIGN = 0x464d4520, VERSION = 0x10000, BANDS = 48, SOURCE_COPY = 0x00cc0020, LARGEST = 0x7ffffff;
const NO_BOUNDS = [0, 0, -1, -1] as const;

export function sceneEmf({ width, height, scene, media }: Picture, fonts: Fonts): Uint8Array {
  const written = new Records();
  written.add(R.mapMode, bytes('u4', ANISOTROPIC));
  written.add(R.windowSize, bytes('i4', INCH, INCH));
  written.add(R.viewSize, bytes('i4', PIXELS, PIXELS));
  written.add(R.backMode, bytes('u4', TRANSPARENT));
  written.add(R.textAlign, bytes('u4', BASELINE));
  const page: Drawn = { written, fonts, media };
  for (const item of scene) draw(item, IDENTITY, 1, page);
  return written.finish(width, height);
}

class Records {
  readonly #all: Uint8Array[] = [];
  #length = HEAD;

  add(type: number, ...parts: readonly Uint8Array[]): void {
    const length = parts.reduce((sum, part) => sum + part.length, 8), padded = Math.ceil(length / 4) * 4;
    this.#all.push(bytes('u4', type, padded), ...parts, new Uint8Array(padded - length));
    this.#length += padded;
    this.count++;
  }
  count = 1;                               // the header is the first

  finish(width: number, height: number): Uint8Array {
    this.add(R.end, bytes('u4', 0, 16, 20));
    const [across, down] = [width, height].map((side) => Math.max(1, Math.round((side / 72) * PIXELS))) as [number, number], [mmX, mmY] = [width, height].map((side) => Math.max(1, Math.round((side / 72) * 2540))) as [number, number];
    const [pixelsX, pixelsY, millimetersX, millimetersY, microX, microY] = SCREEN;
    return concat([
      bytes('u4', R.header, HEAD), bytes('i4', 0, 0, across - 1, down - 1, 0, 0, mmX, mmY), bytes('u4', SIGN, VERSION, this.#length, this.count), bytes('u2', Object.keys(HANDLES).length + 1, 0),
      bytes('u4', 0, 0, 0, pixelsX, pixelsY, millimetersX, millimetersY, 0, 0, 0, microX, microY), ...this.#all,
    ]);
  }

  // A tool for one thing only, which is thrown away behind it.
  with(handle: number, type: number, data: readonly Uint8Array[], use: () => void): void {
    this.add(type, bytes('u4', handle), ...data);
    this.add(R.select, bytes('u4', handle));
    use();
    this.add(R.select, bytes('u4', handle === HANDLES.pen ? NO_PEN : NO_BRUSH));
    this.add(R.drop, bytes('u4', handle));
  }
}

interface Drawn { readonly written: Records; readonly fonts: Fonts; readonly media: Picture['media'] }

function draw(item: Item, matrix: Matrix, opacity: number, page: Drawn): void {
  const { written } = page;
  switch (item.type) {
    case 'group': {
      const inside = item.transform ? multiply(matrix, item.transform) : matrix, visible = opacity * (item.opacity ?? 1);
      const items = (): void => { for (const each of item.items) draw(each, inside, visible, page); };
      if (item.clip) within(written, item.clip, item.clipRule, inside, items);
      else items();
      break;
    }
    case 'path': drawPath(written, item.path, item.rule, item.fill, item.stroke, matrix, opacity); break;
    case 'text': if (item.text.trim() && item.fill) drawText(item, matrix, opacity, page); break;
    case 'image': drawImage(item, matrix, opacity, page);
  }
}

const unit = (value: number): number => Math.max(-LARGEST, Math.min(LARGEST, Math.round(value * UNIT))) || 0;
const scaleOf = ([a, b, c, d]: Matrix): number => Math.sqrt(Math.abs(a * d - b * c));

// On white, for a metafile knows nothing of what shows through.
const colorOf = ([red, green, blue, alpha]: Rgba, opacity: number): Uint8Array =>
  bytes('u1', ...[red, green, blue].map((part) => Math.round(255 - (255 - Math.max(0, Math.min(255, part))) * Math.max(0, Math.min(1, alpha * opacity)))), 0);

// ---- paths ----

function tracePath(written: Records, path: PathData, rule: 'nonzero' | 'evenodd' | undefined, matrix: Matrix): void {
  const at = (x: number, y: number): readonly [number, number] => transformPoint(matrix, x, y).map(unit) as [number, number];
  let [x, y] = [0, 0];
  written.add(R.fillMode, bytes('u4', rule === 'evenodd' ? 1 : 2));
  written.add(R.beginPath);
  const curve = (x1: number, y1: number, x2: number, y2: number, toX: number, toY: number): void =>
    written.add(R.bezierTo, bytes('i4', ...NO_BOUNDS, 3, ...at(x1, y1), ...at(x2, y2), ...at(toX, toY)));
  for (const command of path) {
    switch (command[0]) {
      case 'M': case 'L': written.add(command[0] === 'M' ? R.moveTo : R.lineTo, bytes('i4', ...at(command[1], command[2]))); break;
      case 'C': curve(command[1], command[2], command[3], command[4], command[5], command[6]); break;
      case 'Q': {
        const [, middleX, middleY, toX, toY] = command, near = (from: number, middle: number): number => from + ((middle - from) * 2) / 3;
        curve(near(x, middleX), near(y, middleY), near(toX, middleX), near(toY, middleY), toX, toY);
        break;
      }
      case 'Z': written.add(R.close); continue;
    }
    [x, y] = command.slice(-2) as [number, number];
  }
  written.add(R.endPath);
}

function within(written: Records, clip: PathData, rule: 'nonzero' | 'evenodd' | undefined, matrix: Matrix, use: () => void): void {
  written.add(R.save);
  tracePath(written, clip, rule, matrix);
  written.add(R.clip, bytes('u4', WITHIN));
  use();
  written.add(R.restore, bytes('i4', -1));
}

function drawPath(written: Records, path: PathData, rule: 'nonzero' | 'evenodd' | undefined, fill: Paint | undefined, stroke: Stroke | undefined, matrix: Matrix, opacity: number): void {
  if (fill?.type === 'linear') {
    within(written, path, rule, matrix, () => bands(written, path, fill, matrix, opacity));
    if (stroke) drawPath(written, path, rule, undefined, stroke, matrix, opacity);
    return;
  }
  const inside = fill && flatOf(fill), line = stroke && flatOf(stroke.paint), filled = inside && inside[3] * opacity > 0 ? inside : undefined, lined = stroke && line && line[3] * opacity > 0 ? line : undefined;
  if (!filled && !lined) return;
  const paint = (): void => { tracePath(written, path, rule, matrix); written.add(filled && lined ? R.fillAndStroke : filled ? R.fill : R.stroke, bytes('i4', ...NO_BOUNDS)); };
  const withPen = (): void => { if (stroke && lined) written.with(HANDLES.pen, R.pen, penOf(stroke, lined, scaleOf(matrix), opacity), paint); else paint(); };
  if (filled) written.with(HANDLES.brush, R.brush, [bytes('u4', 0), colorOf(filled, opacity), bytes('u4', 0)], withPen);
  else withPen();
}

const GEOMETRIC = 0x10000, DASHED = 7, CAPS = { round: 0, square: 0x100, butt: 0x200 } as const, JOINS = { round: 0, bevel: 0x1000, miter: 0x2000 } as const;

function penOf(stroke: Stroke, color: Rgba, scale: number, opacity: number): Uint8Array[] {
  const { width, cap, join, dash } = lineOf(stroke), lengths = dash.length % 2 ? [...dash, ...dash] : dash, thinnest = 5; // a quarter of a point
  const style = GEOMETRIC | (lengths.length ? DASHED : 0) | CAPS[cap] | JOINS[join];
  return [
    bytes('u4', 0, 0, 0, 0, style, Math.max(thinnest, unit(width * scale)), 0), colorOf(color, opacity), bytes('u4', 0, lengths.length, ...lengths.map((length) => Math.max(1, unit(length * scale)))),
  ];
}

// One color for paints that a metafile does not have: that of the first thing in a pattern, the middle one of a fade.
function flatOf(paint: Paint): Rgba | undefined {
  if (paint.type === 'solid') return paint.color;
  if (paint.type !== 'pattern') return colorAt(paint, 0.5);
  const found = paint.tile.find((item) => item.type === 'path' && item.fill?.type === 'solid');
  return found?.type === 'path' && found.fill?.type === 'solid' ? found.fill.color : undefined;
}

function colorAt({ stops }: GradientPaint, at: number): Rgba | undefined {
  const after = stops.find((stop) => stop.at >= at) ?? stops.at(-1), before = stops.findLast((stop) => stop.at <= at) ?? stops[0];
  if (!after || !before) return undefined;
  const share = after.at > before.at ? (at - before.at) / (after.at - before.at) : 0;
  return before.color.map((part, i) => part + (after.color[i]! - part) * share) as unknown as Rgba;
}

// A fade along a line as stripes across it, over all of the path. The first and the last go on to its ends.
function bands(written: Records, path: PathData, paint: GradientPaint & { readonly type: 'linear' }, matrix: Matrix, opacity: number): void {
  const [[x1, y1], [x2, y2]] = [paint.from, paint.to], long = (x2 - x1) ** 2 + (y2 - y1) ** 2, points = path.flatMap((command) => (command[0] === 'Z' ? [] : [command.slice(-2) as unknown as readonly [number, number]]));
  if (!long || !points.length) return;
  const along = points.map(([x, y]) => ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / long), across = points.map(([x, y]) => ((y - y1) * (x2 - x1) - (x - x1) * (y2 - y1)) / long);
  const least = (values: readonly number[]): number => values.reduce((found, value) => Math.min(found, value), Infinity), most = (values: readonly number[]): number => -least(values.map((value) => -value));
  const [first, last, left, right] = [Math.min(0, least(along)) - 1, Math.max(1, most(along)) + 1, least(across) - 1, most(across) + 1];
  const place = (t: number, side: number): readonly [number, number] => [x1 + t * (x2 - x1) - side * (y2 - y1), y1 + t * (y2 - y1) + side * (x2 - x1)];
  for (let i = 0; i < BANDS; i++) {
    const color = colorAt(paint, (i + 0.5) / BANDS), from = i ? i / BANDS : first; // each reaches to the end, so that no gap is seen between two
    if (color) drawPath(written, [['M', ...place(from, left)], ['L', ...place(last, left)], ['L', ...place(last, right)], ['L', ...place(from, right)], ['Z']], undefined, { type: 'solid', color }, undefined, matrix, opacity);
  }
}

// ---- text ----

const FACE = 32, DEFAULT_CHARSET = 1, FONT = 320, TEXT_AT = 76;

function drawText({ x, y, width, text, font, fill }: TextItem, matrix: Matrix, opacity: number, { written, fonts }: Drawn): void {
  const color = fill && flatOf(fill), scale = scaleOf(matrix), size = unit(font.size * scale);
  if (!color || !(color[3] * opacity) || !size) return;
  const angle = Math.round((-Math.atan2(matrix[1], matrix[0]) * 1800) / Math.PI), place = transformPoint(matrix, x, y).map(unit), name = utf16(font.family.slice(0, FACE - 1));
  const data = concat([bytes('i4', -size, 0, angle, angle, font.bold ? 700 : 400), bytes('u1', font.italic ? 1 : 0, 0, 0, DEFAULT_CHARSET, 0, 0, 0, 0), name]);
  // How far each character goes on, of the width that all have together.
  const characters = [...text], guessed = characters.map((character) => fonts.width(character, font)), sum = guessed.reduce((all, one) => all + one, 0), steps: number[] = [];
  let reached = 0, before = 0;
  for (const [i, character] of characters.entries()) {
    reached += sum ? (guessed[i]! / sum) * width * scale : (width * scale) / characters.length;
    steps.push(unit(reached) - before, ...new Array<number>(character.length - 1).fill(0));
    before = unit(reached);
  }
  const encoded = utf16(text), padding = new Uint8Array(encoded.length % 4), scaled = new Uint8Array(new Float32Array([1, 1]).buffer);
  written.with(HANDLES.font, R.font, [data, new Uint8Array(FONT - data.length)], () => {
    written.add(R.textColor, colorOf(color, opacity));
    written.add(R.text, bytes('i4', ...NO_BOUNDS, 1), scaled, bytes('i4', ...place, text.length, TEXT_AT, 0, ...NO_BOUNDS, TEXT_AT + encoded.length + padding.length), encoded, padding, bytes('i4', ...steps));
  });
}

// ---- pictures ----

const BITMAP = 40, PIXELS_AT = 80;

function drawImage({ image, bounds, crop = { x: 0, y: 0, width: 1, height: 1 } }: ImageItem, matrix: Matrix, opacity: number, { written, media }: Drawn): void {
  const { data } = entryOf(media, image) ?? {};
  if (!data || !isPng(data)) return;       // what is in old metafiles are pixels, which became PNGs
  const { width, height, data: pixels } = decodePng(data), stride = Math.ceil((width * 3) / 4) * 4, rows = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { // from the bottom up, blue first
    const from = (y * width + x) * 4, to = (height - 1 - y) * stride + x * 3, share = (pixels[from + 3]! / 255) * opacity;
    for (let part = 0; part < 3; part++) rows[to + 2 - part] = Math.round(255 + (pixels[from + part]! - 255) * share);
  }
  const [left, top] = transformPoint(matrix, bounds.x, bounds.y).map(unit) as [number, number], [right, bottom] = transformPoint(matrix, bounds.x + bounds.width, bounds.y + bounds.height).map(unit) as [number, number];
  const paint = (): void => written.add(
    R.pixels, bytes('i4', ...NO_BOUNDS, left, top, Math.round(crop.x * width), Math.round((1 - crop.y - crop.height) * height), Math.round(crop.width * width), Math.round(crop.height * height)),
    bytes('u4', PIXELS_AT, BITMAP, PIXELS_AT + BITMAP, rows.length, 0, SOURCE_COPY), bytes('i4', right - left, bottom - top),
    bytes('u4 i4 i4 u2 u2 u4 u4 i4 i4 u4 u4', BITMAP, width, height, 1, 24, 0, rows.length, 0, 0, 0, 0), rows,
  );
  within(written, rectPath(bounds), undefined, matrix, paint);
}
