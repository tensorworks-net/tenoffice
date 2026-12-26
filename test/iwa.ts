// Makes small files as Pages and Numbers do, for tests: messages from plain values, wrapped as objects of an .iwa file.
import { writeZip } from '../src/core/package/zip.ts';

export type Value = number | string | Uint8Array | { readonly float: number } | { readonly double: number } | Fields;
export interface Fields { readonly [field: number]: Value | readonly Value[] | undefined }
export interface Obj { readonly id: number; readonly type: number; readonly fields: Fields }

export const ref = (id: number): Fields => ({ 1: id });
const varint = (value: number): number[] => { const out: number[] = []; for (; value >= 128; value = Math.floor(value / 128)) out.push((value % 128) + 128); return [...out, value]; };
const bits = (value: number, size: 4 | 8): number[] => { const view = new DataView(new ArrayBuffer(size)); if (size === 4) view.setFloat32(0, value, true); else view.setFloat64(0, value, true); return [...new Uint8Array(view.buffer)]; };

export function message(fields: Fields): number[] {
  return Object.entries(fields).filter(([, values]) => values !== undefined).flatMap(([field, values]) => ((Array.isArray(values) ? values : [values]) as Value[]).flatMap((value): number[] => {
    const tag = (kind: number): number[] => varint(Number(field) * 8 + kind);
    if (typeof value === 'number') return [...tag(0), ...varint(value)];
    if (typeof value === 'object' && 'float' in value) return [...tag(5), ...bits(value.float as number, 4)];
    if (typeof value === 'object' && 'double' in value) return [...tag(1), ...bits(value.double as number, 8)];
    const data = typeof value === 'string' ? [...new TextEncoder().encode(value)] : value instanceof Uint8Array ? [...value] : message(value as Fields);
    return [...tag(2), ...varint(data.length), ...data];
  }));
}

// All of it as new bytes, which is Snappy too.
export function iwa(objects: readonly Obj[]): Uint8Array<ArrayBuffer> {
  const plain = objects.flatMap(({ id, type, fields }) => { const data = message(fields), info = message({ 1: id, 2: { 1: type, 3: data.length } }); return [...varint(info.length), ...info, ...data]; });
  const block = [...varint(plain.length), 62 << 2, plain.length - 1 & 255, plain.length - 1 >> 8 & 255, plain.length - 1 >> 16, ...plain];
  return Uint8Array.of(0, block.length & 255, block.length >> 8 & 255, block.length >> 16, ...block);
}
export const applePackage = (objects: readonly Obj[]): Uint8Array<ArrayBuffer> => writeZip([{ name: 'Index/Document.iwa', data: iwa(objects) }]);
