// Builds small pictures for the tests: numbers to bytes, records to metafiles.
import { concat } from '../package/bytes.ts';
import type { Item, Scene } from '../paint/scene.ts';

type Write = (view: DataView, at: number, value: number, littleEndian: boolean) => void;
const numbers = (size: number, write: Write) => (...values: number[]): Part => (littleEndian) => {
  const bytes = new Uint8Array(values.length * size), view = new DataView(bytes.buffer);
  values.forEach((value, i) => write(view, i * size, value, littleEndian));
  return bytes;
};

export type Part = Uint8Array | string | ((littleEndian: boolean) => Uint8Array);
export const u8 = (...values: number[]): Part => Uint8Array.from(values);
export const u16 = numbers(2, (view, at, value, littleEndian) => view.setUint16(at, value, littleEndian)); // negative ones too
export const u32 = numbers(4, (view, at, value, littleEndian) => view.setUint32(at, value, littleEndian));
export const f32 = numbers(4, (view, at, value, littleEndian) => view.setFloat32(at, value, littleEndian));
export const wide = (text: string): Part => Uint8Array.from(Array.from(text).flatMap((character) => [character.charCodeAt(0) & 255, character.charCodeAt(0) >> 8]));

const put = (littleEndian: boolean) => (...parts: Part[]): Uint8Array<ArrayBuffer> => concat(parts.map((part) =>
  (typeof part === 'function' ? part(littleEndian) : typeof part === 'string' ? Uint8Array.from(part, (character) => character.charCodeAt(0)) : part)));
export const little = put(true);
export const big = put(false);

// An EMF of 100 by 100 points for a device whose pixels are points.
export function emf(...records: (readonly [type: number, ...parts: Part[]])[]): Uint8Array<ArrayBuffer> {
  const body = records.map(([type, ...parts]) => {
    const data = little(...parts), padded = concat([data, new Uint8Array(-data.length & 3)]);
    return little(u32(type, padded.length + 8), padded);
  });
  const header = little(u32(1, 108), u32(0, 0, 100, 100), u32(0, 0, 3528, 3528), ' EMF', u32(0x10000, 0, records.length + 2, 0, 0, 0, 0), u32(720, 720), u32(254, 254), u32(0, 0, 0), u32(254000, 254000));
  return concat([header, ...body, little(u32(14, 20, 0, 0, 20))]);
}

// The same with GDI+ records, which are inside of a comment.
export const emfPlus = (...records: (readonly [type: number, flags: number, ...parts: Part[]])[]): Uint8Array<ArrayBuffer> => emf(plusComment(...records));
export function plusComment(...records: (readonly [type: number, flags: number, ...parts: Part[]])[]): readonly [number, ...Part[]] {
  const body = little(...records.map(([type, flags, ...parts]) => {
    const data = little(...parts);
    return little(u16(0x4000 + type, flags), u32(data.length + 12, data.length), data);
  }));
  return [70, u32(body.length + 4), 'EMF+', body];
}

// A WMF whose window is 100 by 100 units, and as many points large. Arguments are given in the file's order.
export function wmf(...records: (readonly [type: number, ...parts: Part[]])[]): Uint8Array<ArrayBuffer> {
  const placeable = little(u32(0x9ac6cdd7), u16(0, 0, 0, 100, 100, 72), u32(0), u16(0));
  const body = records.map(([type, ...parts]) => {
    const data = little(...parts), padded = concat([data, new Uint8Array(data.length & 1)]);
    return little(u32(padded.length / 2 + 3), u16(type), padded);
  });
  return little(placeable, u16(1, 9, 0x300), u32(0), u16(10), u32(0), u16(0), ...body, u32(3), u16(0));
}

// A bitmap without a file header: rows of bytes from the bottom up.
export const dib = (width: number, height: number, depth: number, palette: readonly number[], bits: readonly number[], compression = 0): Uint8Array<ArrayBuffer> =>
  little(u32(40, width, height), u16(1, depth), u32(compression, bits.length, 0, 0, palette.length, 0), u32(...palette), Uint8Array.from(bits));

// All that is drawn, without the groups it is in.
export const flat = (scene: Scene): Exclude<Item, { type: 'group' }>[] => scene.flatMap((item) => (item.type === 'group' ? flat(item.items) : [item]));

// A path in letters and whole numbers.
export const drawn = (item: Item | undefined): string => (item?.type === 'path' ? item.path.map(([command, ...values]) => command + values.map((value) => Math.round(value)).join(' ')).join(' ') : '');
