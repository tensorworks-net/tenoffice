// Plays enhanced metafiles, [MS-EMF]: Windows' vector pictures, a header and then a record for each call to GDI. Files
// written by GDI+ carry a second, better recording in comments, see `emfplus.ts`; where there is one it is played.
import type { Rgba } from '../color.ts';
import type { Fonts } from '../fonts/fonts.ts';
import { multiply, type Matrix } from '../paint/scene.ts';
import { bitBlt, alphaBlend, createPatternBrush, dibsToDevice, gradientFill, maskBlt, plgBlt, stretchBlt, stretchDibs, transparentBlt } from './emf-bitmaps.ts';
import { PlusPlayer } from './emfplus.ts';
import { decodeBytes, glyphText, symbolCharacters } from './charsets.ts';
import { createBrush, createPen, STOCK, type LogFont, type Tool } from './gdi-tools.ts';
import { pair, readEmfHeader, rect, type Bounds } from './emf-header.ts';
import { Gdi, ISOTROPIC, type Pair } from './gdi.ts';
import { characterSteps } from './metafile-text.ts';
import { Reader } from './reader.ts';
import { Recorder, type RawPicture } from './recorder.ts';
import { atOnce, type Steps } from './slices.ts';

const EOF = 14, COMMENT = 70, PLUS = 0x2b464d45, FIRST_STOCK = 0x80000000;

export const playEmf = (data: Uint8Array, fonts: Fonts, depth = 0): RawPicture => atOnce(emfSteps(data, fonts, depth));

export function* emfSteps(data: Uint8Array, fonts: Fonts, depth = 0): Steps<RawPicture> {
  const header = readEmfHeader(data), { width, height } = header;
  const recorder = new Recorder(data.length);
  const player: Player = { gdi: new Gdi({ ...header, recorder, fonts, depth }), tools: new Map() };
  let plus: PlusPlayer | undefined, number = 0;
  for (const { type, reader } of records(data)) {
    if (type === EOF) break;
    try {
      const isPlus = type === COMMENT && reader.left >= 8 && reader.skip(4).u32() === PLUS;
      if (isPlus && number === 1) plus = new PlusPlayer(player.gdi.target); // a recording that starts later is only of a part
      if (isPlus) plus?.play(reader);
      else if (!plus || plus.leavesToGdi) RECORDS[type]?.(player.gdi, reader, player);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error; // a damaged record is one thing missing
    }
    number++;
    yield;
  }
  return recorder.finish(width, height);
}

// Each reader starts with its record, for offsets count from there, and stands behind its type and size.
function* records(data: Uint8Array): Generator<{ readonly type: number; readonly reader: Reader }> {
  for (const file = new Reader(data); file.left >= 8; ) {
    const type = file.u32(), size = file.u32();
    if (size < 8 || size - 8 > file.left) {
      if (size < 8) return;
      file.at -= 8;
      yield { type, reader: new Reader(data, file.at, data.length).skip(8) };
      return;
    }
    file.at -= 8;
    yield { type, reader: file.sub(size).skip(8) };
  }
}

export interface Player {
  readonly gdi: Gdi;
  readonly tools: Map<number, Tool>;
}

type Play = (gdi: Gdi, reader: Reader, player: Player) => void;

// ---- what records are made of ----

const shortPair = (reader: Reader): Pair => [reader.i16(), reader.i16()];
const matrix = (reader: Reader): Matrix => [reader.f32(), reader.f32(), reader.f32(), reader.f32(), reader.f32(), reader.f32()];

const BY_INDEX = 1;
export function color(gdi: Gdi, reader: Reader): Rgba {
  const red = reader.u8(), green = reader.u8(), blue = reader.u8(), kind = reader.u8();
  const indexed = kind === BY_INDEX ? gdi.state.palette?.colors[red | (green << 8)] : undefined;
  return indexed ? [...indexed, 1] : [red, green, blue, 1];
}

type ReadPair = (reader: Reader) => Pair;
const points = (reader: Reader, read: ReadPair): Pair[] => reader.list(reader.skip(16).u32(), read === pair ? 8 : 4, read);

function figures(reader: Reader, read: ReadPair): Pair[][] {
  const count = reader.skip(16).u32();
  reader.skip(4);
  return reader.list(count, 4, () => reader.u32()).map((length) => reader.list(length, read === pair ? 8 : 4, read));
}

// The rectangles of a region, behind its header.
function region(reader: Reader): Bounds[] {
  const header = reader.u32(), count = reader.skip(4).u32();
  return reader.skip(header - 12).list(count, 16, rect);
}

const wide = (bytes: Uint8Array): string => new TextDecoder('utf-16le').decode(bytes);

// ---- tools ----

function readFont(reader: Reader): LogFont {
  const [height, width, angle] = [reader.i32(), reader.i32(), reader.i32()];
  const weight = reader.skip(4).i32();
  const [italic, underline, strike, charset] = reader.bytes(4);
  const [family = ''] = wide(reader.skip(4).bytes(Math.min(64, reader.left & ~1))).split('\0');
  return { type: 'font', family, height, width, angle: angle / 10, bold: weight > 550, italic: !!italic, underline: !!underline, strike: !!strike, charset: charset! };
}

// ---- text ----

const CLIPPED = 4, OPAQUE = 2, GLYPHS = 0x10, RIGHT_TO_LEFT = 0x80, NO_RECT = 0x100, SMALL = 0x200, WITH_Y = 0x2000;
const SYMBOL_CHARSET = 2, ADVANCED = 2;

// In a dual recording the EMF copy follows the EMF+ drawing command. Its system font and
// Unicode labels may identify the code page of an embedded WMF. Only look a short way
// ahead, to the next EMF+ comment at most. A damaged copy must not cost us the picture.
export function alternativeText(data: Uint8Array) {
  const labels: string[] = [];
  let charset = 0, count = 0;
  try {
    for (const { type, reader } of records(data)) {
      if (type === EOF || (type === COMMENT && reader.left >= 8 && reader.skip(4).u32() === PLUS)) break;
      if (++count > 4096) return;
      if (type === 82) {
        const font = readFont(reader.skip(4));
        if (font.family === 'System') charset = font.charset;
      } else if (type === 84) {
        const length = reader.skip(36).u32(), offset = reader.u32(), options = reader.u32();
        if (length > 256 || offset < 76 || options & GLYPHS) return;
        labels.push(wide(reader.seek(offset).bytes(length * 2)));
      } else if (type === 83 || type === 96 || type === 97 || type === 108) return; // other text records
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return;
  }
  return charset > 2 && labels.length ? { charset, labels } : undefined;
}

// The strings of a record, whose characters, rectangles and distances lie anywhere in it.
function text(gdi: Gdi, reader: Reader, isWide: boolean, count = 1): void {
  const advanced = reader.skip(16).u32() === ADVANCED;
  reader.skip(8);
  if (count !== 1) count = reader.u32();
  for (const [x, y, length, offset, options, bounds, distances] of reader.list(count, 40, () =>
    [reader.i32(), reader.i32(), reader.u32(), reader.u32(), reader.u32(), rect(reader), reader.u32()] as const)) {
    gdi.target.recorder.spendPath(length); // several may be the same piece of the record
    const bytes = length ? reader.seek(offset).bytes(isWide ? length * 2 : length) : new Uint8Array(0);
    const steps = options & WITH_Y ? length * 2 : length, spaced = distances > 0 && reader.start + distances + steps * 4 <= reader.end;
    const given = spaced ? reader.seek(distances).list(steps, 4, () => reader.i32()) : undefined;
    show(gdi, x, y, bytes, isWide, options, { given, rect: options & NO_RECT ? undefined : bounds, advanced });
  }
}

function smallText(gdi: Gdi, reader: Reader): void {
  const x = reader.i32(), y = reader.i32(), length = reader.u32(), options = reader.u32(), advanced = reader.u32() === ADVANCED;
  reader.skip(8);
  const bounds = options & NO_RECT ? undefined : rect(reader), isWide = !(options & SMALL);
  show(gdi, x, y, reader.bytes(isWide ? length * 2 : length), isWide, options, { rect: bounds, advanced });
}

function show(gdi: Gdi, x: number, y: number, bytes: Uint8Array, isWide: boolean, options: number, { given, ...rest }: { given?: readonly number[]; rect?: Bounds; advanced: boolean }): void {
  const { charset } = gdi.state.font;
  let string: string, starts: readonly number[] | undefined;
  if (isWide) {
    string = wide(bytes);
    if (options & GLYPHS) string = glyphText(string, gdi.state.font.family, gdi.target.fonts);
    if (charset === SYMBOL_CHARSET) string = symbolCharacters(string);
  } else {
    ({ text: string, from: starts } = decodeBytes(bytes, charset));
  }
  const steps = given && characterSteps(given, (options & WITH_Y) !== 0, string.length, starts);
  gdi.text(x, y, string, { ...rest, ...steps, opaque: (options & OPAQUE) !== 0, clipped: (options & CLIPPED) !== 0, rtl: (options & RIGHT_TO_LEFT) !== 0 });
}

// ---- the records ----

const polyline = (read: ReadPair, curved: boolean, onwards: boolean): Play => (gdi, reader) =>
  gdi.polyline(points(reader, read), curved, onwards ? gdi.state.position : undefined);
const polyDraw = (read: ReadPair): Play => (gdi, reader) => {
  const places = points(reader, read);
  gdi.polyDraw(places, [...reader.bytes(places.length)]);
};
const arc = (kind: 'arc' | 'chord' | 'pie' | 'to'): Play => (gdi, reader) => gdi.arc(kind, rect(reader), pair(reader), pair(reader));
const paintPath = (filled: boolean, outlined: boolean): Play => (gdi, reader) => gdi.paintPath(filled, outlined);
const scale = ([x, y]: Pair, reader: Reader): Pair => {
  const [acrossTimes, acrossOver, downTimes, downOver] = rect(reader);
  return [(x * acrossTimes) / (acrossOver || 1), (y * downTimes) / (downOver || 1)];
};
const toolAt = (tools: Player['tools'], handle: number): Tool | undefined => (handle >= FIRST_STOCK ? STOCK[handle - FIRST_STOCK] : tools.get(handle));

function fillRegion(gdi: Gdi, reader: Reader, brush: Tool | undefined, frame?: Pair): void {
  const fill = brush?.type === 'brush' ? gdi.fill(brush) : undefined;
  if (fill) gdi.paintRegion(region(reader), fill, frame);
}

const RECORDS: Readonly<Record<number, Play>> = {
  2: polyline(pair, true, false),
  3: (gdi, reader) => gdi.polygons([points(reader, pair)]),
  4: polyline(pair, false, false),
  5: polyline(pair, true, true),
  6: polyline(pair, false, true),
  7: (gdi, reader) => gdi.polylines(figures(reader, pair)),
  8: (gdi, reader) => gdi.polygons(figures(reader, pair)),
  9: ({ state }, reader) => { if (state.mapMode >= ISOTROPIC) state.windowExtent = pair(reader); },
  10: ({ state }, reader) => { state.windowOrigin = pair(reader); },
  11: ({ state }, reader) => { if (state.mapMode >= ISOTROPIC) state.viewportExtent = pair(reader); },
  12: ({ state }, reader) => { state.viewportOrigin = pair(reader); },
  13: ({ state }, reader) => { state.brushOrigin = pair(reader); },
  15: (gdi, reader) => gdi.pixel(...pair(reader), color(gdi, reader)),
  17: (gdi, reader) => gdi.setMapMode(reader.u32()),
  18: ({ state }, reader) => { state.opaque = reader.u32() === 2; },
  19: ({ state }, reader) => { state.rule = reader.u32() === 2 ? 'nonzero' : 'evenodd'; },
  20: ({ state }, reader) => { state.mixMode = reader.u32(); },
  22: ({ state }, reader) => { state.textAlign = reader.u32(); },
  24: (gdi, reader) => { gdi.state.textColor = color(gdi, reader); },
  25: (gdi, reader) => { gdi.state.backColor = color(gdi, reader); },
  26: (gdi, reader) => gdi.moveClip(...pair(reader)),
  27: (gdi, reader) => gdi.moveTo(...pair(reader)),
  28: (gdi) => gdi.fixClip(),
  29: (gdi, reader) => gdi.clipRect(...rect(reader), true),
  30: (gdi, reader) => gdi.clipRect(...rect(reader), false),
  31: ({ state }, reader) => { state.viewportExtent = scale(state.viewportExtent, reader); },
  32: ({ state }, reader) => { state.windowExtent = scale(state.windowExtent, reader); },
  33: (gdi) => gdi.save(),
  34: (gdi, reader) => gdi.restore(reader.i32()),
  35: ({ state }, reader) => { state.world = matrix(reader); },
  36: ({ state }, reader) => {
    const change = matrix(reader), mode = reader.u32();
    state.world = mode === 1 ? [1, 0, 0, 1, 0, 0] : mode === 2 ? multiply(state.world, change) : mode === 3 ? multiply(change, state.world) : change;
  },
  37: (gdi, reader, { tools }) => {
    const tool = toolAt(tools, reader.u32());
    if (tool) gdi.select(tool);
  },
  38: (gdi, reader, { tools }) => {
    const handle = reader.u32(), style = reader.u32(), [width] = pair(reader);
    tools.set(handle, createPen(style, Math.abs(width), { type: 'brush', color: color(gdi, reader) }));
  },
  39: (gdi, reader, { tools }) => void tools.set(reader.u32(), createBrush(reader.u32(), color(gdi, reader), reader.u32())),
  40: (gdi, reader, { tools }) => void tools.delete(reader.u32()),
  41: (gdi, reader) => gdi.angleArc(...pair(reader), reader.u32(), reader.f32(), reader.f32()),
  42: (gdi, reader) => gdi.ellipse(...rect(reader)),
  43: (gdi, reader) => gdi.rectangle(...rect(reader)),
  44: (gdi, reader) => gdi.roundRect(...rect(reader), ...pair(reader)),
  45: arc('arc'),
  46: arc('chord'),
  47: arc('pie'),
  48: (gdi, reader, { tools }) => {
    const palette = tools.get(reader.u32());
    if (palette?.type === 'palette') gdi.select(palette);
  },
  49: (gdi, reader, { tools }) => {
    const handle = reader.u32(), count = reader.skip(2).u16();
    tools.set(handle, { type: 'palette', colors: paletteColors(reader, count) });
  },
  50: (gdi, reader, { tools }) => {
    const handle = reader.u32(), start = reader.u32(), old = tools.get(handle);
    if (old?.type !== 'palette') return;
    const palette = { type: 'palette', colors: old.colors.toSpliced(start, reader.u32(), ...paletteColors(reader, (reader.left / 4) | 0)).slice(0, MOST_COLORS) } as const;
    tools.set(handle, palette);
    if (gdi.state.palette === old) gdi.select(palette);
  },
  54: (gdi, reader) => gdi.lineTo(...pair(reader)),
  55: arc('to'),
  56: polyDraw(pair),
  57: ({ state }, reader) => { state.clockwise = reader.u32() === 2; },
  58: ({ state }, reader) => {
    const limit = reader.u32();            // meant to be a whole number, but Windows writes a fraction
    state.miterLimit = limit < 0x10000 ? limit : new Reader(reader.data, reader.at - 4).f32();
  },
  59: (gdi) => gdi.beginPath(),
  60: (gdi) => gdi.endPath(),
  61: (gdi) => gdi.closeFigure(),
  62: paintPath(true, false),
  63: paintPath(true, true),
  64: paintPath(false, true),
  66: (gdi) => gdi.widenPath(),
  67: (gdi, reader) => gdi.clipToPath(reader.u32()),
  68: (gdi) => gdi.abandonPath(),
  71: (gdi, reader, { tools }) => { fillRegion(gdi, reader, toolAt(tools, reader.skip(20).u32())); },
  72: (gdi, reader, { tools }) => { fillRegion(gdi, reader, toolAt(tools, reader.skip(20).u32()), pair(reader)); },
  73: (gdi, reader) => gdi.invertRegion(region(reader.skip(20))),
  74: (gdi, reader) => fillRegion(gdi, reader.skip(20), gdi.state.brush),
  75: (gdi, reader) => {
    const size = reader.u32(), mode = reader.u32();
    if (size) gdi.combineClip(mode, gdi.regionPath(region(reader)));
    else gdi.state.clip = [];
  },
  76: bitBlt,
  77: stretchBlt,
  78: maskBlt,
  79: plgBlt,
  80: dibsToDevice,
  81: stretchDibs,
  82: (gdi, reader, { tools }) => void tools.set(reader.u32(), readFont(reader)),
  83: (gdi, reader) => text(gdi, reader, false),
  84: (gdi, reader) => text(gdi, reader, true),
  85: polyline(shortPair, true, false),
  86: (gdi, reader) => gdi.polygons([points(reader, shortPair)]),
  87: polyline(shortPair, false, false),
  88: polyline(shortPair, true, true),
  89: polyline(shortPair, false, true),
  90: (gdi, reader) => gdi.polylines(figures(reader, shortPair)),
  91: (gdi, reader) => gdi.polygons(figures(reader, shortPair)),
  92: polyDraw(shortPair),
  93: createPatternBrush(true),
  94: createPatternBrush(false),
  95: (gdi, reader, { tools }) => {
    const handle = reader.u32(), style = reader.skip(16).u32(), width = reader.u32();
    const brushStyle = reader.u32(), brushColor = color(gdi, reader), hatch = reader.u32();
    const custom = reader.list(Math.min(16, reader.u32()), 4, () => reader.u32()); // Windows takes no more
    const geometric = (style & 0x10000) !== 0;
    tools.set(handle, createPen(style, geometric ? width : 0, createBrush(brushStyle, brushColor, hatch), custom));
  },
  96: (gdi, reader) => text(gdi, reader, false, 0),
  97: (gdi, reader) => text(gdi, reader, true, 0),
  108: smallText,
  114: alphaBlend,
  116: transparentBlt,
  118: gradientFill,
  120: ({ state }, reader) => {
    const extra = reader.i32(), count = reader.i32();
    state.wordSpacing = count > 0 ? extra / count : 0;
  },
};

const MOST_COLORS = 1024;                  // no device had more
const paletteColors = (reader: Reader, count: number) => reader.list(Math.min(count, MOST_COLORS), 4, () => {
  const [red, green, blue] = reader.bytes(4);
  return [red!, green!, blue!] as const;
});
