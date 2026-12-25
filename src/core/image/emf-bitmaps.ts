// The records of EMF files that have bitmaps in them, and gradients, which are a kind of picture as well.
import { multiply, solid, transformPoint, type Matrix } from '../paint/scene.ts';
import { transformPath } from './clip.ts';
import { isPng } from './png.ts';
import { readDib, type DibOptions } from './dib.ts';
import { rect, color, type Player } from './emf.ts';
import { PIXEL } from './gdi-tools.ts';
import { box, type Gdi, type Pair } from './gdi.ts';
import type { Media } from '../document/document.ts';
import { createRaster, cropRaster, type Raster } from './raster.ts';
import type { Reader } from './reader.ts';
import { COPY } from './rop.ts';

type Picture = Raster | Media;

const PALETTE_COLORS = 1, MONO_COLORS = 2; // DIB_PAL_…: what the color table has instead of colors

interface Place { readonly header: number; readonly headerSize: number; readonly bits: number; readonly bitsSize: number }
const place = (reader: Reader): Place => ({ header: reader.u32(), headerSize: reader.u32(), bits: reader.u32(), bitsSize: reader.u32() });

function bitmap(gdi: Gdi, reader: Reader, { header, headerSize, bits, bitsSize }: Place, usage: number, options: DibOptions = {}): { picture: Picture; topDown: boolean } | undefined {
  if (!headerSize) return undefined;
  const { palette, textColor, backColor } = gdi.state;
  const start = reader.start + header;
  const dib = readDib(reader.data.subarray(start, start + headerSize), reader.data.subarray(reader.start + bits, reader.start + bits + bitsSize), {
    ...options,
    ...(usage === PALETTE_COLORS && { palette: palette?.colors ?? [] }),
    ...(usage === MONO_COLORS && { mono: [[textColor[0], textColor[1], textColor[2]], [backColor[0], backColor[1], backColor[2]]] }),
  });
  gdi.target.recorder.spend(dib.width * dib.height);
  const picture = dib.decode();
  return { picture: 'data' in picture ? picture : asMedia(picture), topDown: dib.topDown };
}

const asMedia = (data: Uint8Array): Media => ({ type: isPng(data) ? 'image/png' : 'image/jpeg', data });

// The part a record wants of it. Of an embedded file that is always all.
function part(picture: Picture, x: number, y: number, width: number, height: number): Picture {
  if ('type' in picture || !width || !height) return picture;
  return cropRaster(picture, Math.min(x, x + width), Math.min(y, y + height), Math.abs(width), Math.abs(height));
}

const four = (reader: Reader) => rect(reader); // x, y, width, height

// ---- records ----

export function bitBlt(gdi: Gdi, reader: Reader): void {
  const target = four(reader.skip(16)), rop = (reader.u32() >> 16) & 255;
  const x = reader.i32(), y = reader.i32();
  blt(gdi, reader, target, rop, [x, y, target[2], target[3]]);
}

export function stretchBlt(gdi: Gdi, reader: Reader): void {
  const target = four(reader.skip(16)), rop = (reader.u32() >> 16) & 255;
  const x = reader.i32(), y = reader.i32();
  const at = reader.at;
  const width = reader.skip(24 + 4 + 4 + 16).i32(), height = reader.i32();
  reader.at = at;
  blt(gdi, reader, target, rop, [x, y, width, height]);
}

function blt(gdi: Gdi, reader: Reader, target: readonly number[], rop: number, [x, y, width, height]: readonly [number, number, number, number]): void {
  reader.skip(24 + 4);                     // the source's transform and back color
  const usage = reader.u32(), source = bitmap(gdi, reader, place(reader), usage);
  // An operation that wants a source and has none is nothing.
  if (source) gdi.blit(target, rop, part(source.picture, x, y, width, height));
  else if (((rop >> 2) & 0x33) === (rop & 0x33)) gdi.blit(target, rop);
}

export function maskBlt(gdi: Gdi, reader: Reader): void {
  const target = four(reader.skip(16)), rops = reader.u32();
  const x = reader.i32(), y = reader.i32();
  const usage = reader.skip(28).u32(), source = bitmap(gdi, reader, place(reader), usage);
  const maskX = reader.i32(), maskY = reader.i32(), maskUsage = reader.u32(), mask = bitmap(gdi, reader, place(reader), maskUsage);
  if (!source) return;
  const picture = part(source.picture, x, y, target[2], target[3]);
  gdi.blit(target, (rops >> 16) & 255, mask ? masked(picture, part(mask.picture, maskX, maskY, target[2], target[3])) : picture);
}

// Holes where the mask is black.
function masked(picture: Picture, mask: Picture): Picture {
  if ('type' in picture || 'type' in mask || mask.width !== picture.width || mask.height !== picture.height) return picture;
  const data = picture.data.slice();
  for (let at = 0; at < data.length; at += 4) if (!mask.data[at]) data[at + 3] = 0;
  return { ...picture, data };
}

export function plgBlt(gdi: Gdi, reader: Reader): void {
  reader.skip(16);
  const corner = (): Pair => transformPoint(gdi.matrix, reader.i32(), reader.i32());
  const onto = parallelogram([corner(), corner(), corner()]);
  const source = four(reader);
  const usage = reader.skip(28).u32(), found = bitmap(gdi, reader, place(reader), usage);
  const maskX = reader.i32(), maskY = reader.i32(), maskUsage = reader.u32(), mask = bitmap(gdi, reader, place(reader), maskUsage);
  if (!found) return;
  const picture = part(found.picture, ...source);
  gdi.blitOnto(onto, COPY, mask ? masked(picture, part(mask.picture, maskX, maskY, source[2], source[3])) : picture);
}

// Puts the unit square where its corners go: top left, top right, bottom left.
export const parallelogram = ([[x, y], [rightX, rightY], [downX, downY]]: readonly [Pair, Pair, Pair]): Matrix =>
  [rightX - x, rightY - y, downX - x, downY - y, x, y];

export function stretchDibs(gdi: Gdi, reader: Reader): void {
  const x = reader.skip(16).i32(), y = reader.i32();
  const [fromX, fromY, fromWidth, fromHeight] = four(reader);
  const where = place(reader), usage = reader.u32(), rop = (reader.u32() >> 16) & 255, width = reader.i32(), height = reader.i32();
  const source = bitmap(gdi, reader, where, usage);
  if (!source) return gdi.blit([x, y, width, height], rop);
  gdi.blit([x, y, width, height], rop, fromBottom(source, fromX, fromY, fromWidth, fromHeight));
}

// Here y counts from the first row there is, which is the lowest unless the bitmap is top down.
function fromBottom({ picture, topDown }: { picture: Picture; topDown: boolean }, x: number, y: number, width: number, height: number): Picture {
  return part(picture, x, 'type' in picture || topDown ? y : picture.height - y - height, width, height);
}

export function dibsToDevice(gdi: Gdi, reader: Reader): void {
  const x = reader.skip(16).i32(), y = reader.i32();
  const [fromX, fromY, width, height] = four(reader);
  const where = place(reader), usage = reader.u32(), firstRow = reader.u32(), rows = reader.u32();
  const source = bitmap(gdi, reader, where, usage, { rows });
  if (!source) return;
  // It may come in bands, of which this is one. The size is in device units.
  const top = fromY + height - firstRow - rows, bandHeight = 'type' in source.picture ? height : Math.min(rows, height);
  const [left, down] = transformPoint(gdi.matrix, x, y), [scaleX, , , scaleY] = gdi.target.device;
  gdi.blitOnto([width * scaleX, 0, 0, bandHeight * scaleY, left, down + Math.max(0, top) * scaleY], COPY, part(source.picture, fromX, 0, width, bandHeight));
}

export function alphaBlend(gdi: Gdi, reader: Reader): void {
  const [x, y, width, height] = four(reader.skip(16)), opacity = reader.skip(2).u8() / 255, hasAlpha = reader.u8() === 1;
  const fromX = reader.i32(), fromY = reader.i32();
  const usage = reader.skip(28).u32(), source = bitmap(gdi, reader, place(reader), usage, { alpha: hasAlpha });
  if (!source) return;
  const picture = part(source.picture, fromX, fromY, reader.i32(), reader.i32());
  gdi.target.recorder.image(picture, multiply(gdi.matrix, [width, 0, 0, height, x, y]), gdi.clip, opacity < 1 ? { opacity } : {});
}

export function transparentBlt(gdi: Gdi, reader: Reader): void {
  const target = four(reader.skip(16)), [red, green, blue] = color(gdi, reader);
  const fromX = reader.i32(), fromY = reader.i32();
  const usage = reader.skip(28).u32(), source = bitmap(gdi, reader, place(reader), usage);
  if (!source) return;
  gdi.blit(target, COPY, withoutColor(part(source.picture, fromX, fromY, reader.i32(), reader.i32()), red, green, blue));
}

function withoutColor(picture: Picture, red: number, green: number, blue: number): Picture {
  if ('type' in picture) return picture;
  const data = picture.data.slice();
  for (let at = 0; at < data.length; at += 4) if (data[at] === red && data[at + 1] === green && data[at + 2] === blue) data[at + 3] = 0;
  return { ...picture, data };
}

export function patternBrush(gdi: Gdi, reader: Reader, { tools }: Player): void {
  const handle = reader.u32(), usage = reader.u32(), pattern = bitmap(gdi, reader, place(reader), usage)?.picture;
  if (!pattern) return;
  const [width, height] = 'type' in pattern ? [8, 8] : [pattern.width, pattern.height];
  tools.set(handle, { type: 'brush', pattern, width: width * PIXEL, height: height * PIXEL });
}

// ---- gradients ----

const ACROSS = 0, TRIANGLES = 2;

export function gradientFill(gdi: Gdi, reader: Reader): void {
  const count = reader.skip(16).u32(), shapes = reader.u32(), mode = reader.u32();
  const corners = reader.list(count, 16, () => {
    const x = reader.i32(), y = reader.i32(), channel = () => reader.u16() / 257;
    const corner = { x, y, color: [channel(), channel(), channel(), 1] as const };
    reader.skip(2);
    return corner;
  });
  const { recorder } = gdi.target, matrix = gdi.matrix;
  for (const indexes of reader.list(shapes, mode === TRIANGLES ? 12 : 8, () => reader.list(mode === TRIANGLES ? 3 : 2, 4, () => reader.u32()))) {
    const [a, b, c] = indexes.map((index) => corners[index]);
    if (!a || !b) continue;
    if (mode === TRIANGLES) {
      if (c) triangle(gdi, [a, b, c]);
      continue;
    }
    const from = transformPoint(matrix, a.x, a.y), to = mode === ACROSS ? transformPoint(matrix, b.x, a.y) : transformPoint(matrix, a.x, b.y);
    const same = a.color.every((channel, i) => channel === b.color[i]);
    const fill = same ? solid(a.color) : { type: 'linear', from, to, stops: [{ at: 0, color: a.color }, { at: 1, color: b.color }] } as const;
    recorder.add({ type: 'path', path: transformPath(box(a.x, a.y, b.x, b.y), matrix), fill }, gdi.clip);
  }
}

interface Corner { readonly x: number; readonly y: number; readonly color: readonly number[] }

// A color in every corner: a small picture on the parallelogram that the triangle is half of. Colors change evenly, so
// stretching it adds nothing wrong.
function triangle(gdi: Gdi, corners: readonly [Corner, Corner, Corner]): void {
  const SIZE = 32, raster = createRaster(SIZE, SIZE);
  const [a, b, c] = corners;
  for (let row = 0, at = 0; row < SIZE; row++) {
    for (let column = 0; column < SIZE; column++, at += 4) {
      const right = (column + 0.5) / SIZE, down = (row + 0.5) / SIZE;
      for (let i = 0; i < 3; i++) raster.data[at + i] = Math.max(0, Math.min(255, a.color[i]! + right * (b.color[i]! - a.color[i]!) + down * (c.color[i]! - a.color[i]!)));
      raster.data[at + 3] = 255;
    }
  }
  const place = ({ x, y }: Corner): Pair => transformPoint(gdi.matrix, x, y);
  const [p, q, r] = [place(a), place(b), place(c)];
  const outline = { path: [['M', ...p], ['L', ...q], ['L', ...r], ['Z']], rule: 'nonzero' } as const;
  gdi.target.recorder.image(raster, parallelogram([p, q, r]), [...gdi.clip, outline]);
}
