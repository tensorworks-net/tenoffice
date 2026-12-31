// Formatting in Word's binary files is a list of single modifications: a code of two bytes that says which property, and
// the new value ([MS-DOC] 2.2.5, Sprm and Prl). What each code means for the model is in tables, one for each kind of
// thing that is formatted, which serve for reading and for writing.
import { Reader } from '../../core/image/reader.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { Bytes } from './bytes.ts';

export type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export interface Codec<P> {
  read(value: Reader, props: Mutable<P>, context: ReadContext): void;
  // The value's bytes, or undefined if the property is not there.
  write?(props: P, context: WriteContext): ArrayLike<number> | undefined;
}
// In the order in which they are written: of two that say the same, the one that older versions know comes first.
export type Codecs<P> = ReadonlyMap<number, Codec<P>>;
export const codecs = <P>(...entries: readonly (readonly [code: number, codec: Codec<P>])[]): Codecs<P> => new Map(entries);

export interface Prl {
  readonly code: number;
  readonly value: Uint8Array;              // without the count that some begin with
}

const T_DEF_TABLE = 0xd608, P_CHG_TABS = 0xc615, P_CHG_TABS_PAPX = 0xc60d;
// By the highest three bits of the code. 0: the value begins with its length.
const SIZES = [1, 1, 2, 4, 2, 2, 0, 3];

// Up to where the data stops making sense.
export function readPrls(data: Uint8Array): Prl[] {
  const prls: Prl[] = [];
  let at = 0;
  while (at + 2 < data.length) {
    const code = data[at]! | (data[at + 1]! << 8);
    at += 2;
    let size = SIZES[code >> 13]!;
    if (code === T_DEF_TABLE) {
      size = (data[at]! | (data[at + 1]! << 8)) - 1;
      at += 2;
    } else if (!size) {
      size = data[at++]!;
      if (code === P_CHG_TABS && size === 255) {
        const deleted = data[at]!;
        size = 2 + deleted * 4 + (data[at + 1 + deleted * 4] ?? 0) * 3;
      }
    }
    if (code === 0 || size < 0 || at + size > data.length) break;
    prls.push({ code, value: data.subarray(at, at + size) });
    at += size;
  }
  return prls;
}

export function writePrl(to: Bytes, code: number, value: ArrayLike<number>): void {
  // PChgTabsPapx has no long form. A full set of removals and additions fits in two separate changes.
  if (code === P_CHG_TABS_PAPX && value.length > 255) {
    const at = 1 + 2 * value[0]!, bytes = Array.from(value);
    to.u16(code).u8(at + 1).bytes(bytes.slice(0, at)).u8(0);
    to.u16(code).u8(1 + bytes.length - at, 0).bytes(bytes.slice(at));
    return;
  }
  to.u16(code);
  if (code === T_DEF_TABLE) to.u16(value.length + 1);
  else if (!SIZES[code >> 13]) to.u8(Math.min(255, value.length));
  to.bytes(value);
}

// Applies the modifications the table knows to `props`. One whose value is damaged is left out.
export function applyPrls<P>(prls: readonly Prl[], table: Codecs<P>, props: Mutable<P>, context: ReadContext): void {
  for (const { code, value } of prls) {
    try {
      table.get(code)?.read(new Reader(value), props, context);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
}

export function writeProps<P>(to: Bytes, props: P, table: Codecs<P>, context: WriteContext): void {
  for (const [code, codec] of table) {
    const value = codec.write?.(props, context);
    if (value) writePrl(to, code, value);
  }
}

// Formatting changed while changes are tracked: first what it was, then a wall, then what is different now, and somewhere
// who did it and when.
export function changesOf(prls: readonly Prl[], wall: number, changes: readonly number[]): { readonly before: readonly Prl[]; readonly change?: Reader } {
  const at = prls.findLastIndex(({ code }) => code === wall), change = prls.findLast(({ code }) => changes.includes(code));
  return { before: at >= 0 && prls[at]!.value[0] ? prls.slice(0, at) : prls, ...(change && change.value.length >= 7 && { change: new Reader(change.value) }) };
}

export function reset(props: object, except: ReadonlySet<string>): void {
  for (const key of Object.keys(props)) if (!except.has(key)) delete (props as Record<string, unknown>)[key];
}

export function without<P extends object>(props: P, keys: readonly (keyof P)[]): P {
  const rest = { ...props };
  for (const key of keys) if (key in rest) delete rest[key];
  return rest;
}

// ---- common kinds ----

type KeysOf<P, V> = { [K in keyof P]-?: NonNullable<P[K]> extends V ? K : never }[keyof P];

export const LONGEST = 31680;                // no length may be more than 22 inches
export const u16 = (value: number): readonly number[] => [value & 255, (value >> 8) & 255];
export const u32 = (value: number): readonly number[] => [value & 255, (value >> 8) & 255, (value >> 16) & 255, value >>> 24];
export const i16 = (value: number): readonly number[] => u16(Math.max(-LONGEST, Math.min(LONGEST, Math.round(value))));

// A property that one code is all about.
export function property<P, K extends keyof P>(
  key: K,
  read: (value: Reader, context: ReadContext) => P[K] | undefined,
  write?: (value: NonNullable<P[K]>, context: WriteContext) => ArrayLike<number> | undefined,
): Codec<P> {
  return {
    read(value, props, context) {
      const result = read(value, context);
      if (result !== undefined) (props as Mutable<P>)[key] = result;
    },
    ...(write && {
      write(props: P, context: WriteContext) {
        const value = props[key];
        return value === undefined || value === null ? undefined : write(value, context);
      },
    }),
  };
}

export const flag = <P>(key: KeysOf<P, boolean>): Codec<P> =>
  property<P, KeysOf<P, boolean>>(key, (value) => (value.u8() !== 0) as P[KeysOf<P, boolean>], (value) => [value ? 1 : 0]);

// A length in twips, or another whole number that is so many parts of what the model counts in.
export const POSITIVE = [0, LONGEST] as const;
// Not less and not more is written than the format allows, in its own units.
export const measure = <P>(key: KeysOf<P, number>, parts = 20, [least, most]: readonly [number, number] = [-LONGEST, LONGEST]): Codec<P> =>
  property<P, KeysOf<P, number>>(key, (value) => (value.i16() / parts) as P[KeysOf<P, number>], (value) => i16(Math.max(least, Math.min(most, (value as number) * parts))));

// Numbers of the file and what the model calls them. The first number for a meaning is the one that is written.
export interface Choice<T extends string> {
  read(value: number): T | undefined;
  write(meaning: T | undefined): number | undefined;
}
export function choice<T extends string>(table: Readonly<Record<number, T>>): Choice<T> {
  const back = new Map<T, number>();
  for (const key in table) if (!back.has(table[key]!)) back.set(table[key]!, Number(key));
  return { read: (value) => table[value], write: (meaning) => (meaning === undefined ? undefined : back.get(meaning)) };
}
export const oneOf = <P, K extends keyof P>(key: K, table: Choice<NonNullable<P[K]> & string>, size: 1 | 2 = 1): Codec<P> =>
  property<P, K>(key, (value) => table.read(size === 1 ? value.u8() : value.u16()) as P[K] | undefined, (value) => {
    const number = table.write(value as NonNullable<P[K]> & string);
    return number === undefined ? undefined : u16(number).slice(0, size);
  });
