// Plays Windows metafiles, [MS-WMF]: what EMF was in 16 bits. A file does not say how large it is, only what its
// coordinates run over; most begin with a header that does ("placeable"), others get their size from who shows them.
import type { Rgba } from '../color.ts';
import type { Fonts } from '../fonts/fonts.ts';
import { sceneBounds } from '../paint/bounds.ts';
import { translation } from '../paint/scene.ts';
import { decodeBytes } from './charsets.ts';
import { isPng, join } from './png.ts';
import { readDib, type Color } from './dib.ts';
import { isEmf, playEmf } from './emf.ts';
import { createBrush, createPen, PIXEL, type Tool } from './gdi-tools.ts';
import { ANISOTROPIC, Gdi, ISOTROPIC, TEXT, type Pair } from './gdi.ts';
import { cropRaster, createRaster, type Raster } from './raster.ts';
import type { Media } from '../document/document.ts';
import { Reader } from './reader.ts';
import { Recorder, type Picture } from './recorder.ts';
import { COPY } from './rop.ts';

const PLACEABLE = 0x9ac6cdd7;

export const isWmf = (data: Uint8Array): boolean => {
  if (data.length < 24) return false;
  const view = new DataView(data.buffer, data.byteOffset);
  if (view.getUint32(0, true) === PLACEABLE) return true;
  const type = view.getUint16(0, true), version = view.getUint16(4, true);
  return (type === 1 || type === 2) && view.getUint16(2, true) === 9 && (version === 0x100 || version === 0x300);
};

export interface WmfHeader {
  readonly origin: Pair;                   // the window: where the coordinates start and how far they go, down if negative
  readonly extent: Pair;
  readonly width: number;                  // points
  readonly height: number;
}

// Nothing if the file leaves both open.
export function readWmfHeader(data: Uint8Array): WmfHeader | undefined {
  const reader = new Reader(data);
  if (reader.u32() === PLACEABLE) {
    const [left, top, right, bottom] = [reader.skip(2).i16(), reader.i16(), reader.i16(), reader.i16()], perInch = reader.u16() || 1440;
    if (left !== right && top !== bottom) {
      return { origin: [left, top], extent: [right - left, bottom - top], width: (Math.abs(right - left) / perInch) * 72, height: (Math.abs(bottom - top) / perInch) * 72 };
    }
  }
  let origin: Pair = [0, 0];
  for (const { type, reader } of records(data)) {
    if (type === SET_WINDOW_ORIGIN) origin = pair(reader);
    if (type !== SET_WINDOW_EXTENT) continue;
    const extent = pair(reader);
    if (extent[0] && extent[1]) return { origin, extent, width: Math.abs(extent[0]) * PIXEL, height: Math.abs(extent[1]) * PIXEL };
  }
  return undefined;
}

export function playWmf(data: Uint8Array, fonts: Fonts): Picture {
  const inner = embedded(data);
  if (inner) return playEmf(inner, fonts);

  // The device is the scene itself, and the picture is as large as it says.
  const header = readWmfHeader(data);
  const recorder = new Recorder();
  const gdi = new Gdi({ recorder, fonts, device: [1, 0, 0, 1, 0, 0], perMillimeter: [72 / 25.4, 72 / 25.4] });
  gdi.state.mapMode = ANISOTROPIC;
  gdi.state.viewportExtent = header ? [header.width, header.height] : [PIXEL, PIXEL];
  if (header) {
    gdi.state.windowOrigin = header.origin;
    gdi.state.windowExtent = header.extent;
  }
  const slots: Slots = [];
  for (const { type, reader } of records(data)) {
    try {
      RECORDS[type]?.(gdi, reader, slots);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  if (header) return recorder.finish(header.width, header.height);
  const picture = recorder.finish(0, 0), { x, y, width, height } = sceneBounds(picture.scene);
  if (!(width > 0 || height > 0)) return { ...picture, width: 1, height: 1 };
  return { ...picture, width: width || 1, height: height || 1, scene: [{ type: 'group', transform: translation(-x, -y), items: picture.scene }] };
}

function* records(data: Uint8Array): Generator<{ readonly type: number; readonly reader: Reader }> {
  const file = new Reader(data);
  if (file.u32() === PLACEABLE) file.skip(18);
  else file.at = 0;
  for (file.skip(18); file.left >= 6; ) {
    const length = file.u32() * 2 - 6, type = file.u16();
    if (type === 0 || length < 0) return;
    yield { type, reader: file.sub(Math.min(length, file.left)) };
  }
}

// An EMF file that was turned into a WMF may be in it still, in pieces, for those who can do better.
function embedded(data: Uint8Array): Uint8Array | undefined {
  const COMMENT = 15, SIGNATURE = 0x43464d57, HEADER = 34;
  const parts: Uint8Array[] = [];
  for (const { type, reader } of records(data)) {
    if (type !== ESCAPE || reader.left < HEADER + 4 || reader.u16() !== COMMENT || reader.skip(2).u32() !== SIGNATURE) continue;
    const length = reader.skip(4 + 4 + 2 + 4 + 4).u32();
    if (length <= reader.left - 8) parts.push(reader.skip(8).bytes(length));
  }
  const whole = join(parts);
  return isEmf(whole) && new Reader(whole, 48).u32() <= whole.length ? whole : undefined;
}

// ---- what records are made of. Most arguments are in the opposite order of the function's ----

const pair = (reader: Reader): Pair => {
  const y = reader.i16();
  return [reader.i16(), y];
};
const point = (reader: Reader): Pair => [reader.i16(), reader.i16()];
const points = (reader: Reader, count: number): Pair[] => reader.list(count, 4, point);
const rect = (reader: Reader): [left: number, top: number, right: number, bottom: number] => {
  const [right, bottom] = pair(reader), [left, top] = pair(reader);
  return [left, top, right, bottom];
};
const area = (reader: Reader): [x: number, y: number, width: number, height: number] => {
  const [width, height] = pair(reader), [x, y] = pair(reader);
  return [x, y, width, height];
};

function color(gdi: Gdi, reader: Reader): Rgba {
  const red = reader.u8(), green = reader.u8(), blue = reader.u8();
  const indexed = reader.u8() === 1 ? gdi.state.palette?.colors[red | (green << 8)] : undefined;
  return indexed ? [...indexed, 1] : [red, green, blue, 1];
}

// ---- objects: they go into the first free slot, so each has to be counted, also those that nothing is done with ----

interface Region { readonly type: 'region'; readonly rects: readonly (readonly number[])[] }
type Slots = (Tool | Region | 'unknown' | undefined)[];

function create(slots: Slots, make: () => Tool | Region | undefined): void {
  let slot = slots.indexOf(undefined);
  if (slot < 0) slot = slots.length;
  slots[slot] = 'unknown';                 // it is taken even if what is in the record cannot be read
  slots[slot] = make() ?? 'unknown';
}

function at<T extends (Tool | Region)['type']>(slots: Slots, slot: number, ...types: T[]): Extract<Tool | Region, { type: T }> | undefined {
  const found = slots[slot];
  return typeof found === 'object' && (types as string[]).includes(found.type) ? (found as Extract<Tool | Region, { type: T }>) : undefined;
}

function readRegion(reader: Reader): Region {
  const scans = reader.skip(10).i16();
  const rects = reader.skip(2 + 8).list(scans, 8, () => {
    const count = reader.u16(), top = reader.u16(), bottom = reader.u16();
    const sides = reader.list(count >> 1, 4, () => [reader.i16(), top, reader.i16(), bottom]);
    reader.skip(2);
    return sides;
  });
  return { type: 'region', rects: rects.flat() };
}

// ---- bitmaps ----

function dib(gdi: Gdi, reader: Reader, usage = 0, rows?: number): { picture: Raster | Media; topDown: boolean } {
  const { palette, textColor, backColor } = gdi.state;
  const mono: [Color, Color] = [[textColor[0], textColor[1], textColor[2]], [backColor[0], backColor[1], backColor[2]]];
  const found = readDib(reader.bytes(reader.left), undefined, { rows, ...(usage === 1 && { palette: palette?.colors ?? [] }), ...(usage === 2 && { mono }) });
  gdi.target.recorder.spend(found.width * found.height);
  const picture = found.decode();
  return { picture: 'data' in picture ? picture : { type: isPng(picture) ? 'image/png' : 'image/jpeg', data: picture }, topDown: found.topDown };
}

// A bitmap as a device had it, rows from the top. Only what does not depend on the device can be told.
function deviceBitmap(gdi: Gdi, reader: Reader, pattern = false): Raster | undefined {
  const width = reader.skip(2).i16(), height = reader.i16(), stride = reader.i16(), depth = reader.skip(1).u8();
  const bits = reader.skip(pattern ? 4 + 18 : 0).bytes(reader.left);
  if (depth !== 1 && depth !== 24 && depth !== 32) return undefined;
  gdi.target.recorder.spend(width * height);
  const raster = createRaster(width, height);
  const { textColor, backColor } = gdi.state;
  for (let y = 0, to = 0; y < height; y++) {
    for (let x = 0; x < width; x++, to += 4) {
      const from = y * stride + (x * depth) / 8;
      const value = depth === 1 ? ((bits[from | 0]! >> (7 - (x & 7))) & 1 ? backColor : textColor) : [bits[from + 2]!, bits[from + 1]!, bits[from]!];
      raster.data.set([value[0]!, value[1]!, value[2]!, 255], to);
    }
  }
  return raster;
}

const part = (picture: Raster | Media, x: number, y: number, width: number, height: number): Raster | Media =>
  ('type' in picture || !width || !height ? picture : cropRaster(picture, Math.min(x, x + width), Math.min(y, y + height), Math.abs(width), Math.abs(height)));

const operation = (reader: Reader): number => (reader.u32() >> 16) & 255;

// BitBlt and StretchBlt, with either kind of bitmap or none.
const blt = (stretched: boolean, independent: boolean): Play => (gdi, reader) => {
  const without = reader.left <= (stretched ? 22 : 18);
  const rop = operation(reader);
  const [sourceWidth, sourceHeight] = stretched ? pair(reader) : [0, 0], [x, y] = pair(reader);
  if (without) reader.skip(2);
  const target = area(reader);
  const picture = without ? undefined : independent ? dib(gdi, reader).picture : deviceBitmap(gdi, reader);
  if (picture) gdi.blit(target, rop, part(picture, x, y, stretched ? sourceWidth : target[2], stretched ? sourceHeight : target[3]));
  else if (((rop >> 2) & 0x33) === (rop & 0x33)) gdi.blit(target, rop);
};

// ---- text ----

const OPAQUE = 2, CLIPPED = 4;

function text(gdi: Gdi, reader: Reader): void {
  const length = reader.u16(), bytes = reader.bytes(length);
  if (length % 2) reader.skip(1);
  gdi.text(...pair(reader), decodeBytes(bytes, gdi.state.font.charset).text);
}

function extendedText(gdi: Gdi, reader: Reader): void {
  const [x, y] = pair(reader), length = reader.u16(), options = reader.u16();
  const rect = options & (OPAQUE | CLIPPED) ? ([reader.i16(), reader.i16(), reader.i16(), reader.i16()] as const) : undefined;
  const { text, from } = decodeBytes(reader.bytes(Math.min(length, reader.left)), gdi.state.font.charset);
  if (length % 2 && reader.left) reader.skip(1);
  const given = length && reader.left >= length * 2 ? reader.list(length, 2, () => reader.i16()) : undefined;
  const advances = given && Array.from({ length: text.length }, (_, i) => given.slice(from[i], from[i + 1]).reduce((sum, advance) => sum + advance, 0));
  gdi.text(x, y, text, { advances, rect, opaque: (options & OPAQUE) !== 0, clipped: (options & CLIPPED) !== 0 });
}

// ---- the records ----

type Play = (gdi: Gdi, reader: Reader, slots: Slots) => void;

const SET_WINDOW_ORIGIN = 0x020b, SET_WINDOW_EXTENT = 0x020c, ESCAPE = 0x0626;

const RECORDS: Readonly<Record<number, Play>> = {
  0x001e: (gdi) => gdi.save(),
  0x0127: (gdi, reader) => gdi.restore(reader.i16()),
  0x0102: ({ state }, reader) => { state.opaque = reader.u16() === 2; },
  // What stretches is stretched to the picture's size. Only units with a size of their own are different.
  0x0103: ({ state }, reader) => {
    const mode = reader.u16();
    state.mapMode = mode === TEXT || mode === ISOTROPIC ? ANISOTROPIC : mode;
  },
  0x0104: ({ state }, reader) => { state.mixMode = reader.u16(); },
  0x0106: ({ state }, reader) => { state.rule = reader.u16() === 2 ? 'nonzero' : 'evenodd'; },
  0x0108: ({ state }, reader) => { state.letterSpacing = reader.i16(); },
  0x0201: (gdi, reader) => { gdi.state.backColor = color(gdi, reader); },
  0x0209: (gdi, reader) => { gdi.state.textColor = color(gdi, reader); },
  0x020a: ({ state }, reader) => {
    const count = reader.u16(), extra = reader.u16();
    state.wordSpacing = count ? extra / count : 0;
  },
  0x012e: ({ state }, reader) => { state.textAlign = reader.u16(); },

  [SET_WINDOW_ORIGIN]: ({ state }, reader) => { state.windowOrigin = pair(reader); },
  [SET_WINDOW_EXTENT]: ({ state }, reader) => { state.windowExtent = pair(reader); },
  0x020f: ({ state }, reader) => {
    const [x, y] = pair(reader);
    state.windowOrigin = [state.windowOrigin[0] + x, state.windowOrigin[1] + y];
  },
  0x0410: ({ state }, reader) => {
    const [downOver, downTimes, acrossOver, acrossTimes] = [reader.i16(), reader.i16(), reader.i16(), reader.i16()];
    state.windowExtent = [(state.windowExtent[0] * acrossTimes) / (acrossOver || 1), (state.windowExtent[1] * downTimes) / (downOver || 1)];
  },

  0x0415: (gdi, reader) => gdi.clipRect(...rect(reader), true),
  0x0416: (gdi, reader) => gdi.clipRect(...rect(reader), false),
  0x0220: (gdi, reader) => gdi.moveClip(...pair(reader)),
  0x012c: (gdi, reader, slots) => {
    const region = at(slots, reader.u16(), 'region');
    gdi.state.clip = region ? [gdi.regionPath(region.rects)] : [];
  },

  0x0213: (gdi, reader) => gdi.lineTo(...pair(reader)),
  0x0214: (gdi, reader) => gdi.moveTo(...pair(reader)),
  0x0324: (gdi, reader) => gdi.polygons([points(reader, reader.u16())]),
  0x0325: (gdi, reader) => gdi.polyline(points(reader, reader.u16())),
  0x0538: (gdi, reader) => gdi.polygons(reader.list(reader.u16(), 2, () => reader.u16()).map((count) => points(reader, count))),
  0x0418: (gdi, reader) => gdi.ellipse(...rect(reader)),
  0x041b: (gdi, reader) => gdi.rectangle(...rect(reader)),
  0x061c: (gdi, reader) => {
    const [width, height] = pair(reader);
    gdi.roundRect(...rect(reader), width, height);
  },
  0x0817: arc('arc'),
  0x081a: arc('pie'),
  0x0830: arc('chord'),
  0x041f: (gdi, reader) => {
    const paint = color(gdi, reader);
    gdi.pixel(...pair(reader), paint);
  },
  0x061d: (gdi, reader) => {
    const rop = operation(reader);
    gdi.blit(area(reader), rop);
  },

  0x0228: (gdi, reader, slots) => fillRegion(gdi, slots, reader.u16(), reader.u16()),
  0x0429: (gdi, reader, slots) => fillRegion(gdi, slots, reader.u16(), reader.u16(), pair(reader)),
  0x012b: (gdi, reader, slots) => fillRegion(gdi, slots, reader.u16()),
  0x012a: (gdi, reader, slots) => gdi.invertRegion(at(slots, reader.u16(), 'region')?.rects ?? []),

  0x0521: text,
  0x0a32: extendedText,

  0x0922: blt(false, false),
  0x0b23: blt(true, false),
  0x0940: blt(false, true),
  0x0b41: blt(true, true),
  0x0f43: (gdi, reader) => {
    const rop = operation(reader), usage = reader.u16(), [width, height] = pair(reader), [x, y] = pair(reader), target = area(reader);
    if (!reader.left) return gdi.blit(target, rop);
    const { picture, topDown } = dib(gdi, reader, usage);
    gdi.blit(target, rop, part(picture, x, 'type' in picture || topDown ? y : picture.height - y - height, width, height));
  },
  0x0d33: (gdi, reader) => {
    const usage = reader.u16(), rows = reader.u16(), firstRow = reader.u16(), [fromX, fromY] = pair(reader), [x, y, width, height] = area(reader);
    const { picture } = dib(gdi, reader, usage, rows), shown = Math.min(rows, height);
    gdi.blit([x, y + Math.max(0, fromY + height - firstRow - rows), width, shown], COPY, part(picture, fromX, 0, width, shown));
  },

  0x012d: (gdi, reader, slots) => {
    const slot = reader.u16(), region = at(slots, slot, 'region'), tool = at(slots, slot, 'pen', 'brush', 'font');
    if (region) gdi.state.clip = [gdi.regionPath(region.rects)];
    else if (tool) gdi.select(tool);
  },
  0x0234: (gdi, reader, slots) => {
    const palette = at(slots, reader.u16(), 'palette');
    if (palette) gdi.select(palette);
  },
  0x01f0: (gdi, reader, slots) => { slots[reader.u16()] = undefined; },
  0x02fa: (gdi, reader, slots) => create(slots, () => {
    const style = reader.u16(), [width] = point(reader);
    return createPen(style, Math.abs(width), { type: 'brush', color: color(gdi, reader) });
  }),
  0x02fc: (gdi, reader, slots) => create(slots, () => createBrush(reader.u16(), color(gdi, reader), reader.u16())),
  0x02fb: (gdi, reader, slots) => create(slots, () => {
    const [height, width, angle] = [reader.i16(), reader.i16(), reader.i16()], weight = reader.skip(2).i16();
    const [italic, underline, strike, charset] = reader.bytes(4);
    const name = reader.skip(4).bytes(Math.min(32, reader.left)), end = name.indexOf(0);
    // The name of a symbol font is not in symbols.
    const { text: family } = decodeBytes(end < 0 ? name : name.subarray(0, end), charset === 2 ? 0 : charset!);
    return { type: 'font', family, height, width, angle: angle / 10, bold: weight > 550, italic: !!italic, underline: !!underline, strike: !!strike, charset: charset! };
  }),
  0x00f7: (gdi, reader, slots) => create(slots, () => {
    const colors = reader.skip(2).list(reader.u16(), 4, () => {
      const [red, green, blue] = reader.bytes(4);
      return [red!, green!, blue!] as const;
    });
    return { type: 'palette', colors };
  }),
  0x06ff: (gdi, reader, slots) => create(slots, () => readRegion(reader)),
  0x0142: (gdi, reader, slots) => create(slots, () => patternBrush(dib(gdi, reader.skip(2), reader.u16()).picture)),
  0x01f9: (gdi, reader, slots) => create(slots, () => {
    const pattern = deviceBitmap(gdi, reader, true);
    return pattern && patternBrush(pattern);
  }),
  0x02fd: (gdi, reader, slots) => create(slots, () => undefined),
  0x06fe: (gdi, reader, slots) => create(slots, () => undefined),
};

function patternBrush(pattern: Raster | Media): Tool {
  const [width, height] = 'type' in pattern ? [8, 8] : [pattern.width, pattern.height];
  return { type: 'brush', pattern, width: width * PIXEL, height: height * PIXEL };
}

function arc(kind: 'arc' | 'pie' | 'chord'): Play {
  return (gdi, reader) => {
    const end = pair(reader), start = pair(reader);
    gdi.arc(kind, rect(reader), start, end);
  };
}

function fillRegion(gdi: Gdi, slots: Slots, region: number, brush?: number, frame?: Pair): void {
  const rects = at(slots, region, 'region')?.rects ?? [], tool = brush === undefined ? gdi.state.brush : at(slots, brush, 'brush');
  const fill = tool && gdi.fill(tool);
  if (fill) gdi.paintRegion(rects, fill, frame);
}
