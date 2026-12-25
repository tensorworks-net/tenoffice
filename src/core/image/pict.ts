// Plays QuickDraw pictures (PICT), which the Mac recorded as Windows did metafiles, into a scene. Pens hang down and to
// the right of the coordinates they are at, and outlines stay inside of the shape.
import type { Rgba } from '../color.ts';
import { BLACK, WHITE } from '../color.ts';
import type { Fonts } from '../fonts/fonts.ts';
import { isSymbolFont } from '../fonts/symbols.ts';
import { decodeText } from '../package/codepage.ts';
import { rectPath, solid, type Matrix, type Paint, type PathCommand, type PathData, type PathItem } from '../paint/scene.ts';
import { arcPath, ellipseIn, ellipsePath, roundRectPath } from './arcs.ts';
import { decodeBytes, SYMBOL } from './charsets.ts';
import { EVERYTHING, transformPath, type Clip } from './clip.ts';
import { brushPaint } from './gdi-tools.ts';
import { placeText, shownText } from './metafile-text.ts';
import { readPictHeader } from './pict-header.ts';
import { box, color, readBits, readPixelPattern, type Box, type Pattern } from './pict-pixels.ts';
import { quickTime } from './pict-quicktime.ts';
import { createRaster, type Raster } from './raster.ts';
import { Reader } from './reader.ts';
import { Recorder, type RawPicture } from './recorder.ts';
import { atOnce, type Steps } from './slices.ts';

const MAC_ROMAN = 10000;
const FAMILIES: Readonly<Record<number, string>> = {
  0: 'Chicago', 1: 'Geneva', 2: 'New York', 3: 'Geneva', 4: 'Monaco', 13: 'Zapf Dingbats', 14: 'Bookman', 16: 'Palatino', 18: 'Zapf Chancery', 20: 'Times',
  21: 'Helvetica', 22: 'Courier', 23: 'Symbol', 33: 'Avant Garde', 34: 'New Century Schoolbook', 2001: 'Arial', 2005: 'Courier New', 2010: 'Times New Roman',
};
const COLORS: Readonly<Record<number, Rgba>> = {
  30: WHITE, 33: BLACK, 69: [252, 243, 5, 1], 137: [242, 8, 132, 1], 205: [221, 8, 6, 1], 273: [2, 171, 234, 1], 341: [0, 128, 17, 1], 409: [0, 0, 212, 1],
};
const BOLD = 1, ITALIC = 2, UNDERLINE = 4;
const FILLED = new Uint8Array(8).fill(255), EMPTY = new Uint8Array(8);
// Ways to draw that leave what is under the white parts, among the eight for patterns (from 8 on) and those for pictures.
const COPY = 0, OR = 1, XOR = 2, TRANSPARENT = 36;

interface Player {
  readonly recorder: Recorder;
  readonly fonts: Fonts;
  readonly families: Record<number, string>;
  matrix: Matrix;                          // to points
  clip: Clip;
  pen: readonly [width: number, height: number];
  penMode: number;
  penPattern: Pattern;
  fillPattern: Pattern;
  backPattern: Pattern;
  foreground: Rgba;
  background: Rgba;
  position: readonly [x: number, y: number];
  corners: readonly [x: number, y: number]; // how wide and high the round ones are
  last: Readonly<Record<string, Shape | undefined>>; // of each kind, for the operations that use it again
  textAt: readonly [x: number, y: number];
  font: number;
  face: number;
  size: number;
  spacing: number;
  wordSpacing: number;
  look?: Look;                             // see `lookOf`
  movie: boolean;                          // a QuickTime picture has been shown. What follows says that one needs QuickTime
}

export const playPict = (data: Uint8Array, fonts: Fonts): RawPicture => atOnce(pictSteps(data, fonts));

export function* pictSteps(data: Uint8Array, fonts: Fonts): Steps<RawPicture> {
  const { left, top, right, bottom, width, height, version, start } = readPictHeader(data);
  if (!(width > 0 && height > 0)) throw new RangeError('A PICT without a size');
  const across = width / (right - left), down = height / (bottom - top);
  const player: Player = {
    recorder: new Recorder(data.length), fonts, matrix: [across, 0, 0, down, -left * across, -top * down], families: { ...FAMILIES }, clip: EVERYTHING,
    pen: [1, 1], penMode: 8, penPattern: FILLED, fillPattern: FILLED, backPattern: EMPTY, foreground: BLACK, background: WHITE,
    position: [0, 0], corners: [0, 0], last: {}, textAt: [0, 0], font: 0, face: 0, size: 12, spacing: 0, wordSpacing: 0, movie: false,
  };
  const END = 0xff, reader = new Reader(data, start, data.length, false);
  try {
    while (reader.left >= version) {
      // Instructions of two bytes start at even places.
      if (version === 2 && (reader.at - start) % 2) reader.skip(1);
      const code = version === 1 ? reader.u8() : reader.u16();
      if (code === END) break;
      const play = OPERATIONS[code];
      if (play) play(player, reader);
      else reader.skip(lengthOf(code, reader));
      yield;
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error; // without lengths there is no way to go on after damage
  }
  return player.recorder.finish(width, height);
}

// Of instructions that are not known, or that nothing is done with.
function lengthOf(code: number, reader: Reader): number {
  const fixed = LENGTHS[code];
  if (fixed !== undefined) return fixed;
  if (code >= 0x8100 || (code >= 0xd0 && code < 0xff)) return reader.u32();
  if (code >= 0x8000 || (code >= 0xb0 && code < 0xd0)) return 0;
  if (code >= 0x100) return (code >> 8) * 2;
  return code >= 0x24 && (code < 0x30 || code >= 0x90) ? reader.u16() : 0;
}
const LENGTHS: Readonly<Record<number, number>> = { 0x05: 2, 0x10: 8, 0x11: 1, 0x15: 2, 0x16: 2, 0x1d: 6, 0x1f: 6, 0xa0: 2 };

// ---- shapes ----

interface Shape {
  readonly path: PathData;
  readonly inner?: PathData;               // where the middle of the pen goes when it stays inside
  readonly open?: boolean;
}
type Kind = (player: Player, reader: Reader) => Shape;

const boxPath = ([left, top, right, bottom]: Box): PathData => rectPath({ x: left, y: top, width: right - left, height: bottom - top });
const within = ({ pen: [width, height] }: Player, [left, top, right, bottom]: Box): Box => {
  const x = left + width / 2, y = top + height / 2;
  return [x, y, Math.max(x, right - width / 2), Math.max(y, bottom - height / 2)];
};
const from = (make: (at: Box, player: Player) => PathData): Kind => (player, reader) => {
  const at = box(reader);
  return { path: make(at, player), inner: make(within(player, at), player) };
};

function polygon(player: Player, reader: Reader): Shape {
  const count = (reader.u16() - 10) >> 2, [right, down] = [player.pen[0] / 2, player.pen[1] / 2];
  const points = reader.skip(8).list(count, 4, () => {
    const y = reader.i16();
    return [reader.i16(), y] as const;
  });
  const path = points.map(([x, y], i): PathCommand => [i ? 'L' : 'M', x, y]);
  return { path, inner: path.map(([kind, x, y]): PathCommand => [kind as 'L', x! + right, y! + down]), open: true };
}

// Rows of places where inside and outside change, given as what is different from the row above.
function region(reader: Reader): PathData {
  const OVER = 0x7fff, size = reader.u16(), whole = box(reader);
  if (size <= 10) return boxPath(whole);
  const rows = reader.sub(size - 10), path: PathCommand[] = [];
  let inside: number[] = [], top = 0;
  while (rows.left >= 2) {
    const y = rows.i16();
    if (y === OVER) break;
    for (let i = 0; i + 1 < inside.length; i += 2) path.push(...boxPath([inside[i]!, top, inside[i + 1]!, y]));
    if (path.length > 1 << 20) throw new RangeError('A region of more pieces than there is time for');
    const changes = new Set(inside);
    for (let x = rows.i16(); x !== OVER; x = rows.i16()) if (!changes.delete(x)) changes.add(x);
    inside = [...changes].sort((a, b) => a - b);
    top = y;
  }
  return path;
}

const KINDS: readonly (readonly [code: number, read: Kind])[] = [
  [0x30, from(boxPath)],
  [0x40, from(([left, top, right, bottom], { corners }) => roundRectPath(left, top, right, bottom, corners[0] / 2, corners[1] / 2))],
  [0x50, from((at) => ellipsePath(ellipseIn(...at)))],
  [0x70, polygon],
  [0x80, (_, reader) => {
    const path = region(reader);
    return { path };
  }],
];

// What is done with a shape, by the last three bits of the instruction: frame, paint, erase, invert, fill.
function draw(player: Player, verb: number, { path, inner, open }: Shape): void {
  const FRAME = 0, ERASE = 2, INVERT = 3, FILL = 4;
  player.recorder.spendPath(path.length);  // it may be the last one again
  if (verb === FRAME) line(player, inner ?? path);
  else {
    const { backPattern, fillPattern, penPattern, penMode } = player, COPIED = 8;
    const fill = verb === INVERT ? solid(BLACK) : verb === ERASE ? paintOf(player, backPattern, COPIED) : verb === FILL ? paintOf(player, fillPattern, COPIED) : paintOf(player, penPattern, penMode);
    const closed: PathData = open && path.length ? [...path, ['Z']] : path;
    if (fill) player.recorder.add({ type: 'path', path: transformPath(closed, player.matrix), fill, rule: 'evenodd' }, player.clip);
  }
}

const shapes = KINDS.flatMap(([base, read]) => [0, 1, 2, 3, 4].flatMap((verb): [number, Play][] => [
  [base + verb, (player, reader) => {
    const shape = read(player, reader);
    player.last = { ...player.last, [base]: shape };
    draw(player, verb, shape);
  }],
  [base + 8 + verb, (player) => {
    const shape = player.last[base];
    if (shape) draw(player, verb, shape);
  }],
]));

// Slices of an ellipse. Angles are clockwise from the top, and reach to the corners of the box they are in at 45°.
const slices = [0, 1, 2, 3, 4].flatMap((verb): [number, Play][] => [0, 8].map((again) => [0x60 + verb + again, (player, reader) => {
  const at = again ? player.last.slice?.path : boxPath(box(reader)), start = reader.i16(), sweep = reader.i16();
  if (!at) return;
  player.last = { ...player.last, slice: { path: at } };
  const [, , corner] = at as unknown as [unknown, unknown, ['L', number, number]], [, left, top] = at[0] as ['M', number, number];
  const whole: Box = [left, top, corner[1], corner[2]], ellipse = ellipseIn(...(verb ? whole : within(player, whole)));
  const arc = arcPath(ellipse, start - 90, sweep);
  draw(player, verb, { path: verb ? [['M', ellipse.x, ellipse.y], ...arc.map((command, i): PathCommand => (i ? command : ['L', command[1]!, command[2]!])), ['Z']] : arc });
}]));

// What the pen draws with. It stays the same object as long as nothing changes, by which the recorder knows lines that
// belong together: a picture may have a million of them.
interface Look {
  readonly from: readonly unknown[];
  readonly line?: Pick<PathItem, 'stroke'>;
  readonly dot?: Pick<PathItem, 'fill'>;
}

function lookOf(player: Player): Look {
  const { look, matrix, pen, penPattern, penMode, foreground, background } = player, from = [matrix, pen, penPattern, penMode, foreground, background];
  if (look?.from.every((value, i) => value === from[i])) return look;
  const paint = pen[0] || pen[1] ? paintOf(player, penPattern, penMode) : undefined, width = ((pen[0] + pen[1]) / 2) * Math.sqrt(matrix[0] * matrix[3]);
  return player.look = { from, ...(paint && { line: { stroke: { paint, width, join: 'miter', miterLimit: 2, cap: 'square' } }, dot: { fill: paint } }) };
}

function line(player: Player, path: PathData): void {
  const { recorder, matrix, clip } = player, look = lookOf(player).line;
  if (look) recorder.extend(transformPath(path, matrix), look, clip);
}

function lineTo(player: Player, x: number, y: number): void {
  const [left, top] = player.position, [width, height] = player.pen, right = width / 2, down = height / 2;
  player.position = [x, y];
  if (x !== left || y !== top) return line(player, [['M', left + right, top + down], ['L', x + right, y + down]]);
  // A line to where it starts is the pen itself. Many pictures are made of such dots.
  const { recorder, matrix, clip } = player, look = lookOf(player).dot;
  if (look) recorder.extend(transformPath(boxPath([x, y, x + width, y + height]), matrix), look, clip);
}

// Patterns are black where the bits are 1, which stands for the foreground.
function paintOf({ foreground, background, recorder }: Player, pattern: Pattern, mode: number): Paint | undefined {
  if (Array.isArray(pattern)) return solid(pattern as unknown as Rgba);
  const tiles = (tile: Raster): Paint | undefined =>
    brushPaint({ type: 'brush', pattern: tile, width: tile.width, height: tile.height }, undefined, [0, 0], (picture) => recorder.keep(picture));
  if (!(pattern instanceof Uint8Array)) return tiles(pattern as Raster);
  const over = (mode & 3) !== COPY, inverted = (mode & 4) !== 0, bits = inverted ? pattern.map((byte) => ~byte) : pattern;
  if (bits.every((byte) => byte === 255)) return solid(foreground);
  if (bits.every((byte) => byte === 0)) return over ? undefined : solid(background);
  const tile = createRaster(8, 8);
  for (let i = 0; i < 64; i++) {
    const set = (bits[i >> 3]! >> (7 - (i & 7))) & 1, [red, green, blue] = set ? foreground : background;
    tile.data.set([red, green, blue, set || !over ? 255 : 0], i * 4);
  }
  return tiles(tile);
}

// ---- pictures ----

const bits = (packed: boolean, direct: boolean, withRegion: boolean): Play => (player, reader) => {
  const { recorder, foreground, background, matrix, clip } = player;
  const { picture, target: [left, top, right, bottom], mode } = readBits(reader, { packed, direct, region: withRegion }, foreground, background, region);
  recorder.spend(picture.width * picture.height);
  // Over what is there already, only the dark parts count.
  if ((mode & ~8) === OR || (mode & ~8) === XOR || mode === TRANSPARENT) {
    const { data } = picture, [red, green, blue] = background;
    for (let at = 0; at < data.length; at += 4) if (data[at] === red && data[at + 1] === green && data[at + 2] === blue) data[at + 3] = 0;
  }
  const [a, , , d, x, y] = matrix;
  recorder.image(picture, [a * (right - left), 0, 0, d * (bottom - top), a * left + x, d * top + y], clip);
};

// ---- text ----

function text(player: Player, reader: Reader, x: number, y: number): void {
  const { fonts, matrix, clip, recorder, face, size, foreground, spacing, wordSpacing, movie } = player;
  const bytes = reader.bytes(reader.u8()), family = player.families[player.font] ?? 'Geneva';
  player.textAt = [x, y];
  if (movie || !bytes.length) return;
  const shown = isSymbolFont(family) ? decodeBytes(bytes, SYMBOL).text : decodeText(bytes, MAC_ROMAN);
  const font = { family, size: size || 12, bold: (face & BOLD) !== 0, italic: (face & ITALIC) !== 0 };
  const spaces = shown.split(' ').length - 1, extra = spacing + (wordSpacing * spaces) / shown.length;
  const line = shownText(fonts, { text: shown, font, fill: solid(foreground), underline: (face & UNDERLINE) !== 0, ...(extra && { spacing: extra }) });
  for (const item of placeText(fonts, line, matrix, x, y)) recorder.add(item, clip);
}

// ---- the instructions ----

type Play = (player: Player, reader: Reader) => void;

const fixed = (reader: Reader): number => reader.i32() / 65536;
const pair = (reader: Reader): [x: number, y: number] => {
  const y = reader.i16();
  return [reader.i16(), y];
};

const OPERATIONS: Readonly<Record<number, Play>> = {
  0x01: (player, reader) => { player.clip = [{ path: transformPath(region(reader), player.matrix), rule: 'nonzero' }]; },
  0x02: (player, reader) => { player.backPattern = reader.bytes(8); },
  0x03: (player, reader) => { player.font = reader.u16(); },
  0x04: (player, reader) => { player.face = reader.u8(); },
  0x06: (player, reader) => { player.wordSpacing = fixed(reader); },
  0x07: (player, reader) => { player.pen = pair(reader); },
  0x08: (player, reader) => { player.penMode = reader.u16(); },
  0x09: (player, reader) => { player.penPattern = reader.bytes(8); },
  0x0a: (player, reader) => { player.fillPattern = reader.bytes(8); },
  0x0b: (player, reader) => { player.corners = pair(reader); },
  0x0c: (player, reader) => {
    const right = reader.i16(), down = reader.i16(), [a, b, c, d, x, y] = player.matrix;
    player.matrix = [a, b, c, d, x - right * a, y - down * d];
  },
  0x0d: (player, reader) => { player.size = reader.u16(); },
  0x0e: (player, reader) => { player.foreground = COLORS[reader.u32()] ?? BLACK; },
  0x0f: (player, reader) => { player.background = COLORS[reader.u32()] ?? WHITE; },
  0x12: (player, reader) => { player.backPattern = readPixelPattern(reader, player.foreground, player.background); },
  0x13: (player, reader) => { player.penPattern = readPixelPattern(reader, player.foreground, player.background); },
  0x14: (player, reader) => { player.fillPattern = readPixelPattern(reader, player.foreground, player.background); },
  0x1a: (player, reader) => { player.foreground = color(reader); },
  0x1b: (player, reader) => { player.background = color(reader); },

  0x20: (player, reader) => {
    player.position = pair(reader);
    lineTo(player, ...pair(reader));
  },
  0x21: (player, reader) => lineTo(player, ...pair(reader)),
  0x22: (player, reader) => {
    const [x, y] = player.position = pair(reader);
    lineTo(player, x + reader.i8(), y + reader.i8());
  },
  0x23: (player, reader) => {
    const [x, y] = player.position;
    lineTo(player, x + reader.i8(), y + reader.i8());
  },
  0x28: (player, reader) => text(player, reader, ...pair(reader)),
  0x29: (player, reader) => text(player, reader, player.textAt[0] + reader.u8(), player.textAt[1]),
  0x2a: (player, reader) => text(player, reader, player.textAt[0], player.textAt[1] + reader.u8()),
  0x2b: (player, reader) => text(player, reader, player.textAt[0] + reader.u8(), player.textAt[1] + reader.u8()),
  0x2c: (player, reader) => {
    const names = reader.sub(reader.u16()), id = names.u16();
    player.families[id] = decodeText(names.bytes(names.u8()), MAC_ROMAN);
  },
  0x2d: (player, reader) => {
    const spacing = reader.sub(reader.u16());
    player.spacing = fixed(spacing);
  },
  ...Object.fromEntries(shapes),
  ...Object.fromEntries(slices),
  0x90: bits(false, false, false),
  0x91: bits(false, false, true),
  0x98: bits(true, false, false),
  0x99: bits(true, false, true),
  0x9a: bits(true, true, false),
  0x9b: bits(true, true, true),
  0xa1: (_, reader) => { reader.skip(2).skip(reader.u16()); },
  0x8200: (player, reader) => {
    const found = quickTime(reader.sub(reader.u32()));
    if (!found) return;
    const { media, target: [left, top, right, bottom] } = found, [a, , , d, x, y] = player.matrix;
    player.recorder.image(media, [a * (right - left), 0, 0, d * (bottom - top), a * left + x, d * top + y], player.clip);
    player.movie = true;
  },
};
