// Plays StarView metafiles into a scene: what the drawing functions of StarOffice were called with, one record for each.
// Left out are the kinds of records that none of our documents has: masks, wallpaper, text in a rectangle, lines of text
// without the text.
import { BLACK, WHITE, type Rgba } from '../color.ts';
import type { Fonts } from '../fonts/fonts.ts';
import { InflateError } from '../package/inflate.ts';
import { pathBounds } from '../paint/bounds.ts';
import { multiply, rectPath, rotation, solid, transformPoint, translation, type Matrix, type Paint, type PathCommand, type PathData, type PathItem, type Rect } from '../paint/scene.ts';
import { angleTo, arcPath, ellipseIn, ellipsePath, roundRectPath } from './arcs.ts';
import { EVERYTHING, intersect, NOTHING, transformClip, transformPath, type Clip } from './clip.ts';
import { fontScale } from './gdi-tools.ts';
import { lineWidth, placeText, shownText, type TextLine } from './metafile-text.ts';
import { Reader } from './reader.ts';
import { Recorder, UNIT, type RawPicture } from './recorder.ts';
import { mixedColor, rasterOperation } from './rop.ts';
import { atOnce, type Steps } from './slices.ts';
import { readMapping, readSvmHeader, versioned } from './svm-header.ts';
import {
  closed, readBitmap, readBitmapWithHoles, readColor, readFont, readGradient, readHatch, readLine, readPolygon, readPolygons, readRegion, readText, readUnicode,
  type Gradient, type Line, type SvmFont,
} from './svm-objects.ts';

const PIXEL = 0.75;                        // points
const HAIRLINE: Line = { width: 0 };
const TOP = 0, BASELINE = 1;               // what of the text is at its place, or else its bottom

// How colors are combined with what is there, as a truth table for `rop.ts`: covering it, XOR, all 0, all 1, inverting it.
const COPY = 0xcc, XOR = 0x66;
const OPERATIONS = [COPY, XOR, 0, 0xff, 0x55];

// What is saved and restored, and the bits that say which part of it.
interface State {
  line?: Rgba;
  fill?: Rgba;
  font: SvmFont;
  textColor: Rgba;
  matrix: Matrix;                          // to points
  clip: Clip;
  operation: number;
  textFill?: Rgba;
  align: number;
  rtl: boolean;
}
const SAVED: Readonly<Record<keyof State, number>> = {
  line: 0x01, fill: 0x02, font: 0x04, textColor: 0x08, matrix: 0x10, clip: 0x20, operation: 0x40, textFill: 0x80, align: 0x100, rtl: 0x800,
};

interface Player {
  readonly recorder: Recorder;
  readonly fonts: Fonts;
  readonly depth: number;                  // how many files this one is inside of
  readonly state: State;
  readonly saved: Partial<State>[];
  skipping: boolean;                       // what follows draws a gradient once more, for those who cannot do it at once
}

export const playSvm = (data: Uint8Array, fonts: Fonts): RawPicture => atOnce(svmSteps(data, fonts));
export const svmSteps = (data: Uint8Array, fonts: Fonts): Steps<RawPicture> => steps(new Reader(data), fonts, 0);

// Leaves the reader at the end of the file, for files inside of others.
function* steps(file: Reader, fonts: Fonts, depth: number): Steps<RawPicture> {
  const { width, height, mapping, count } = readSvmHeader(file);
  const font: SvmFont = { type: 'font', family: 'Arial', height: -12, width: 0, angle: 0, bold: false, italic: false, underline: false, strike: false, charset: 0 };
  const player: Player = {
    recorder: new Recorder(file.data.length), fonts, depth, saved: [], skipping: false,
    state: { line: BLACK, fill: WHITE, font, textColor: BLACK, matrix: mapping, clip: EVERYTHING, operation: COPY, align: TOP, rtl: false },
  };
  for (let i = 0; i < count && file.left >= 8; i++) {
    const type = file.u16(), { version, reader } = versioned(file);
    if (player.skipping && type !== COMMENT && type !== GRADIENT_IN_POLYGONS) continue;
    try {
      RECORDS[type]?.(player, reader, version);
    } catch (error) {
      if (!(error instanceof RangeError || error instanceof InflateError)) throw error; // damaged: on to the next
    }
    yield;
  }
  return player.recorder.finish(width, height);
}

// ---- shapes ----

function draw(player: Player, path: PathData, { fill, line, opacity = 1 }: { readonly fill?: Rgba | Gradient; readonly line?: Line; readonly opacity?: number }): void {
  const { recorder, state: { line: lineColor, clip, matrix, operation } } = player, scale = scaleOf(matrix);
  if (!path.length || !(fill || (line && lineColor))) return;
  const placed = transformPath(path, matrix);
  const item = (shown: (color: Rgba) => Rgba): PathItem => {
    const paint = ([red, green, blue, alpha]: Rgba): Paint => solid(shown([red, green, blue, alpha * opacity]));
    return {
      type: 'path', path: placed,
      ...(fill && { fill: typeof fill === 'function' ? fill(pathBounds(placed)) : paint(fill), rule: 'evenodd' }),
      ...(line && lineColor && { stroke: { ...line, paint: paint(lineColor), width: line.width * scale, ...(line.dash && { dash: line.dash.map((length) => length * scale) }) } }),
    };
  };
  const XOR_PEN = 7;
  if (operation === COPY) recorder.add(item((color) => color), clip);
  else if (operation === 0 || operation === 0xff) recorder.add(item(() => (operation ? WHITE : BLACK)), clip);
  else recorder.invert(item((color) => color), item((color) => mixedColor(XOR_PEN, operation === XOR ? color : WHITE)), clip);
}

const scaleOf = ([a, b, c, d]: Matrix): number => Math.sqrt(Math.abs(a * d - b * c));

const shape = (player: Player, path: PathData, opacity?: number): void => draw(player, path, { fill: player.state.fill, line: HAIRLINE, opacity });

// A line that comes back to where it started has a corner there.
function polyline(player: Player, path: PathCommand[], line: Line | undefined): void {
  const [first] = path, last = path.at(-1), isRound = path.length > 3 && first?.[1] === last?.at(-2) && first?.[2] === last?.at(-1);
  draw(player, isRound ? closed(path) : path, { line });
}

const point = (reader: Reader): readonly [x: number, y: number] => [reader.i32(), reader.i32()];
const corners = (reader: Reader): readonly [left: number, top: number, right: number, bottom: number] => [reader.i32(), reader.i32(), reader.i32(), reader.i32()];
const rect = (reader: Reader): Rect => { const [x, y, width, height] = corners(reader); return { x, y, width, height }; };
// An empty one has a number of its own in place of its right or bottom.
const boxPath = (reader: Reader): PathData => {
  const [x, y, right, bottom] = corners(reader), EMPTY = -32767;
  return right === EMPTY || bottom === EMPTY ? [] : rectPath({ x, y, width: right - x, height: bottom - y });
};

function arc(player: Player, reader: Reader, end: 'open' | 'pie' | 'chord'): void {
  const ellipse = ellipseIn(...corners(reader)), from = angleTo(ellipse, ...point(reader)), to = angleTo(ellipse, ...point(reader));
  const path = arcPath(ellipse, from, to < from ? to - from : to - from - 360); // counterclockwise
  if (end === 'open') draw(player, path, { line: HAIRLINE });
  else shape(player, closed(end === 'pie' ? [...path, ['L', ellipse.x, ellipse.y]] : path));
}

function pixel({ recorder, state }: Player, [x, y]: readonly [number, number], color: Rgba | undefined): void {
  const [left, top] = transformPoint(state.matrix, x, y);
  if (color) recorder.add({ type: 'path', path: rectPath({ x: left, y: top, width: PIXEL, height: PIXEL }), fill: solid(color) }, state.clip);
}

// ---- pictures ----

function image({ recorder, state: { matrix, clip, operation } }: Player, reader: Reader, read: typeof readBitmap, size: 'own' | 'given' | 'part'): void {
  const raster = read(reader, (pixels) => recorder.spend(pixels)), [x, y] = point(reader);
  const [width, height] = size === 'own' ? [(raster.width * PIXEL) / matrix[0], (raster.height * PIXEL) / matrix[3]] : point(reader);
  const part = size === 'part' ? rect(reader) : undefined;
  const crop = part && { x: part.x / raster.width, y: part.y / raster.height, width: part.width / raster.width, height: part.height / raster.height };
  const place = multiply(matrix, [width, 0, 0, height, x, y]);
  if (operation === COPY) recorder.image(raster, place, clip, crop && { crop });
  else recorder.blit(rasterOperation(operation, 0, raster), place, clip);
}

// Another file inside of this one. If it is not known yet where it goes, that and how it fades come after it.
function include({ recorder, fonts, depth, state: { matrix, clip } }: Player, reader: Reader, place?: Rect): void {
  const MOST = 4;
  if (depth >= MOST) return;
  const picture = atOnce(steps(reader, fonts, depth + 1)), { x, y, width, height } = place ?? rect(reader), opacity = place ? 1 : meanOpacity(reader);
  if (picture.width && picture.height && opacity) recorder.include(picture, multiply(matrix, [width / picture.width, 0, 0, height / picture.height, x, y]), clip, UNIT, opacity);
}

// Something that fades is made as transparent as it is in the middle.
function meanOpacity(reader: Reader): number {
  const paint = readGradient(reader)(UNIT), stops = 'stops' in paint ? paint.stops : [];
  return 1 - (stops[0]!.color[0] + stops.at(-1)!.color[0]) / 2 / 255;
}

// ---- text ----

// Text comes in the font's character set first and then, in all but the oldest files, in Unicode. Only a part of it is
// meant. An array says where each of its characters ends.
function text(player: Player, reader: Reader, version: number, given: 'nothing' | 'width' | 'array'): void {
  const { recorder, fonts, state: { font, textColor, matrix, clip, textFill, align, rtl } } = player;
  const [x, y] = point(reader), old = readText(reader, font.charset), width = given === 'width' ? reader.u32() : 0, start = reader.u16(), length = reader.u16();
  const ends = given === 'array' ? reader.list(reader.u32(), 4, () => reader.i32()) : [], text = (version > 1 ? readUnicode(reader) : old).slice(start, start + length);
  if (!text) return;
  const size = -font.height || (16 * PIXEL) / scaleOf(matrix);
  const line = shownText(fonts, {
    text,
    font: { family: font.family, size, ...(font.bold && { bold: true }), ...(font.italic && { italic: true }) },
    fill: solid(textColor), underline: font.underline, strike: font.strike, rtl,
    advances: ends.length >= text.length ? Array.from(text, (_, i) => ends[i]! - (ends[i - 1] ?? 0)) : undefined,
    scale: font.stretch ?? fontScale(fonts, font, size),
  });
  const natural = lineWidth(fonts, line), shown: TextLine = width && natural ? { ...line, scale: (line.scale! * width) / natural } : line;
  const { ascent, descent } = fonts.metrics(line.font), base = align === TOP ? ascent : align === BASELINE ? 0 : -descent;
  const frame = multiply(multiply(matrix, translation(x, y)), rotation(-font.angle));
  if (textFill) {
    const behind = rectPath({ x: 0, y: base - ascent, width: width || natural, height: ascent + descent });
    recorder.add({ type: 'path', path: transformPath(behind, frame), fill: solid(textFill) }, clip);
  }
  for (const item of placeText(fonts, shown, frame, 0, base)) recorder.add(item, clip);
}

// ---- the records ----

const COMMENT = 512, GRADIENT_IN_POLYGONS = 148;
type Play = (player: Player, reader: Reader, version: number) => void;

// A color, and whether there is to be any.
const colorIfAny = (reader: Reader): Rgba | undefined => { const color = readColor(reader); return reader.u8() ? color : undefined; };
const setClip = ({ state }: Player, path: PathData | undefined, narrows: boolean): void => {
  const added = path && { path: transformPath(path, state.matrix), rule: 'evenodd' as const };
  state.clip = !added ? (narrows ? state.clip : EVERYTHING) : narrows ? intersect(state.clip, added) : added.path.length ? [added] : NOTHING;
};

const RECORDS: Readonly<Record<number, Play>> = {
  // Shapes: a pixel, a point, a line, a rectangle, one with round corners, an ellipse and its parts
  100: (player, reader) => pixel(player, point(reader), readColor(reader)),
  101: (player, reader) => pixel(player, point(reader), player.state.line),
  102: (player, reader, version) => draw(player, [['M', ...point(reader)], ['L', ...point(reader)]], { line: version > 1 ? readLine(reader) : HAIRLINE }),
  103: (player, reader) => shape(player, boxPath(reader)),
  104: (player, reader) => shape(player, roundRectPath(...corners(reader), reader.u32(), reader.u32())),
  105: (player, reader) => shape(player, ellipsePath(ellipseIn(...corners(reader)))),
  106: (player, reader) => arc(player, reader, 'open'),
  107: (player, reader) => arc(player, reader, 'pie'),
  108: (player, reader) => arc(player, reader, 'chord'),
  109: (player, reader, version) => {
    let line: Line | undefined = HAIRLINE;
    const path = readPolygon(reader, () => {
      if (version > 1) line = readLine(reader);
      return version > 2 && reader.u8() !== 0;
    });
    polyline(player, path, line);
  },
  110: (player, reader, version) => shape(player, closed(readPolygon(reader, () => version > 1 && reader.u8() !== 0))),
  111: (player, reader, version) => shape(player, readPolygons(reader, version)),

  112: (player, reader, version) => text(player, reader, version, 'nothing'),
  113: (player, reader, version) => text(player, reader, version, 'array'),
  114: (player, reader, version) => text(player, reader, version, 'width'),

  // Bitmaps, and those with holes: in their own size, stretched, and a part of them
  116: (player, reader) => image(player, reader, readBitmap, 'own'),
  117: (player, reader) => image(player, reader, readBitmap, 'given'),
  118: (player, reader) => image(player, reader, readBitmap, 'part'),
  119: (player, reader) => image(player, reader, readBitmapWithHoles, 'own'),
  120: (player, reader) => image(player, reader, readBitmapWithHoles, 'given'),
  121: (player, reader) => image(player, reader, readBitmapWithHoles, 'part'),

  // Ways to fill: a gradient in a rectangle, hatches, half transparent, another file, a gradient in polygons
  125: (player, reader) => draw(player, boxPath(reader), { fill: readGradient(reader) }),
  126: (player, reader) => {
    const path = readPolygons(reader), hatch = readHatch(reader, scaleOf(player.state.matrix));
    draw(player, path, { fill: () => hatch });
  },
  142: (player, reader) => shape(player, readPolygons(reader), 1 - Math.min(reader.u16(), 100) / 100),
  143: (player, reader) => {               // an EPS file, and what to show for it
    const link = versioned(reader).reader.skip(2);
    include(player, reader, rect(reader.skip(link.u32())));
  },
  147: (player, reader) => include(player, reader),
  [GRADIENT_IN_POLYGONS]: (player, reader) => draw(player, readPolygons(reader), { fill: readGradient(reader) }),

  128: (player, reader) => {
    const path = readRegion(reader);
    setClip(player, reader.u8() ? path : undefined, false);
  },
  129: (player, reader) => setClip(player, boxPath(reader), true),
  130: (player, reader) => setClip(player, readRegion(reader), true),
  131: ({ recorder, state }, reader) => {
    const [a, , , d] = state.matrix, [x, y] = point(reader);
    recorder.spendPath(state.clip.reduce((sum, { path }) => sum + path.length, 0));
    state.clip = transformClip(state.clip, translation(x * a, y * d));
  },

  132: ({ state }, reader) => { state.line = colorIfAny(reader); },
  133: ({ state }, reader) => { state.fill = colorIfAny(reader); },
  134: ({ state }, reader) => { state.textColor = readColor(reader) ?? BLACK; },
  135: ({ state }, reader) => { state.textFill = colorIfAny(reader); },
  136: ({ state }, reader) => { state.align = reader.u16(); },
  137: (player, reader) => {
    const { matrix, relative } = readMapping(reader);
    player.state.matrix = relative ? multiply(player.state.matrix, matrix) : matrix;
  },
  138: ({ state }, reader) => { state.font = readFont(reader); },
  139: ({ state, saved }, reader) => {
    const what = reader.u16();
    saved.push(Object.fromEntries(Object.entries(SAVED).filter(([, bit]) => what & bit).map(([name]) => [name, state[name as keyof State]])));
  },
  140: ({ state, saved }) => { Object.assign(state, saved.pop()); },
  141: ({ state }, reader) => { state.operation = OPERATIONS[reader.u16()] ?? COPY; },
  149: ({ state }, reader) => { state.rtl = (reader.u32() & 1) !== 0; },

  [COMMENT]: (player, reader) => {
    const comment = readText(reader);
    if (comment === 'XGRAD_SEQ_BEGIN') player.skipping = true;
    else if (comment === 'XGRAD_SEQ_END') player.skipping = false;
  },
};
