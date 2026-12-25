// Pictures whose colors follow the slide's scheme (RecolorInfoAtom, MS-PPT 2.7.9–2.7.13): a list says which color of a
// metafile becomes which other one, or one of the scheme. DrawingML has nothing like it, so the colors are changed in
// the metafile: a second picture with the colors that are seen.
import { entryOf } from '../../core/entries.ts';
import type { ArtPictures } from '../../core/ole/art/index.ts';
import type { OleRecord } from '../../core/ole/records.ts';
import { Reader } from '../../core/image/reader.ts';
import type { Chart } from '../../core/chart/model.ts';
import type { Picture } from '../../core/drawing/model.ts';
import type { Scheme } from './scheme.ts';
import { guarded } from './styles.ts';

const APPLY = 1, ONE_COLOR = 16, BRUSH = 1, ENTRY = 44;

interface Mapping { readonly colors: ReadonlyMap<number, number>; readonly brushes: ReadonlyMap<number, number> } // 0xBBGGRR, as metafiles have it

function readMapping({ data }: OleRecord, scheme: Scheme): Mapping {
  const colors = new Map<number, number>(), brushes = new Map<number, number>(), reader = new Reader(data);
  const wide = (from: Reader): number => [0, 8, 16].reduce((color, shift) => color | ((from.u16() >> 8) << shift), 0);
  guarded(() => {
    const flags = reader.u16(), count = reader.u16() + reader.u16(), all = wide(reader);
    if (!(flags & APPLY)) return;
    for (let i = 0; i < count; i++) {
      const entry = reader.sub(ENTRY), on = entry.u16() & 1, to = wide(entry), index = entry.u8();
      const variant = entry.skip(1).u16();
      if (variant === BRUSH) entry.skip(2);
      const from = wide(entry), rgb = scheme[index];
      if (on) (variant === BRUSH ? brushes : colors).set(from, flags & ONE_COLOR ? all : rgb ? parseInt(rgb.replace(/(..)(..)(..)/, '$3$2$1'), 16) : to);
    }
  });
  return { colors, brushes };
}

export function recolor(picture: Picture, record: OleRecord, scheme: Scheme, pictures: ArtPictures): Picture {
  const { media } = picture.image, medium = media === undefined ? undefined : entryOf(pictures.media, media);
  const change = medium && (medium.type.endsWith('wmf') ? changeWmf : medium.type.endsWith('emf') ? changeEmf : undefined);
  if (!medium || !change) return picture;
  const mapping = readMapping(record, scheme);
  if (![mapping.colors, mapping.brushes].some((map) => [...map].some(([from, to]) => from !== to))) return picture;
  const data = medium.data.slice();
  return change(data, mapping) ? { ...picture, image: { ...picture.image, media: pictures.put({ ...medium, data }) } } : picture;
}

// The same for the chart that such a picture shows.
export function recolorChart(chart: Chart, record: OleRecord, scheme: Scheme): Chart {
  const { colors, brushes } = readMapping(record, scheme), change = new Map([...brushes, ...colors].map(([from, to]) => [hex(from), hex(to)]));
  return change.size ? changeAll(chart, change) : chart;
}

const hex = (color: number): string => [color, color >> 8, color >> 16].map((part) => (part & 255).toString(16).padStart(2, '0')).join('').toUpperCase();

function changeAll<T>(value: T, change: ReadonlyMap<string, string>): T {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return value;
  if (Array.isArray(value)) return value.map((one: unknown) => changeAll(one, change)) as T;
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, key === 'rgb' && typeof one === 'string' ? change.get(one) ?? one : changeAll(one as unknown, change)])) as T;
}

type Kind = keyof Mapping;

// Changes the color at a place, if it is one of those.
function changeAt(view: DataView, at: number, kind: Kind, mapping: Mapping): boolean {
  if (at + 4 > view.byteLength) return false;
  const from = view.getUint32(at, true) & 0xffffff, to = mapping[kind].get(from) ?? mapping.colors.get(from);
  if (to === undefined || to === from) return false;
  view.setUint32(at, to, true);
  return true;
}

// By the function's number: where in its parameters the color is.
const WMF: Readonly<Record<number, readonly [at: number, kind: Kind]>> = { 0x209: [6, 'colors'], 0x201: [6, 'colors'], 0x2fa: [12, 'colors'], 0x2fc: [8, 'brushes'] };
const PLACEABLE = 0x9ac6cdd7, PLACEABLE_SIZE = 22, HEADER_WORDS = 9;

function changeWmf(data: Uint8Array, mapping: Mapping): boolean {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let changed = false, at = (data.length >= 4 && view.getUint32(0, true) === PLACEABLE ? PLACEABLE_SIZE : 0) + HEADER_WORDS * 2;
  while (at + 6 <= data.length) {
    const size = view.getUint32(at, true) * 2, place = WMF[view.getUint16(at + 4, true)];
    if (size < 6) break;
    if (place && changeAt(view, at + place[0], place[1], mapping)) changed = true;
    at += size;
  }
  return changed;
}

const EMF: Readonly<Record<number, readonly [at: number, kind: Kind]>> = { 24: [8, 'colors'], 25: [8, 'colors'], 38: [24, 'colors'], 39: [16, 'brushes'], 95: [40, 'colors'] };

function changeEmf(data: Uint8Array, mapping: Mapping): boolean {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let changed = false;
  for (let at = 0; at + 8 <= data.length;) {
    const size = view.getUint32(at + 4, true), place = EMF[view.getUint32(at, true)];
    if (size < 8) break;
    if (place && changeAt(view, at + place[0], place[1], mapping)) changed = true;
    at += size;
  }
  return changed;
}
