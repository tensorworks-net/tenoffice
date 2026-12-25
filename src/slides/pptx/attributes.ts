// Attributes as tables: which property an attribute is, and how its text and the property's value turn into each other.
// One table serves for reading and for writing.
import { angle, bool, fraction, length as readLength, number, toAngle, toFraction, toLength } from '../../core/drawing/ooxml/values.ts';
import { entryOf, setEntry } from '../../core/entries.ts';

export interface Codec<T> {
  read(text: string): T | undefined;       // undefined: not a value of this kind, as if it were not there
  write(value: T): string;
}

export type AttributeTable<T> = { readonly [K in keyof T]?: readonly [attribute: string, codec: Codec<NonNullable<T[K]>>] };

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export function readAttributes<T>(attributes: Readonly<Record<string, string>> | undefined, table: AttributeTable<T>): Partial<Mutable<T>> {
  const result: Partial<Mutable<T>> = {};
  for (const key in table) {
    const [name, codec] = table[key]!;
    const text = entryOf(attributes, name), value = text === undefined ? undefined : codec.read(text);
    if (value !== undefined) result[key] = value;
  }
  return result;
}

export function writeAttributes<T>(value: T, table: AttributeTable<T>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const key in table) {
    const [name, codec] = table[key]!, property = value[key];
    if (property !== undefined && property !== null) setEntry(result, name, codec.write(property));
  }
  return result;
}

export const attributeNames = <T>(table: AttributeTable<T>): string[] => Object.values<readonly [string, unknown] | undefined>(table).map((entry) => entry![0]);

// ---- codecs ----

export const text: Codec<string> = { read: (value) => value, write: (value) => value };
export const word = <T extends string>(...allowed: readonly T[]): Codec<T> => ({ read: (value) => allowed.find((one) => one === value), write: (value) => value });
// Words that mean something else in the model than in the file.
export const renamed = <T extends string>(names: Readonly<Record<string, T>>): Codec<T> => ({
  read: (value) => entryOf(names, value),
  write: (value) => Object.keys(names).find((name) => entryOf(names, name) === value) ?? value,
});
export const flag: Codec<boolean> = { read: bool, write: (value) => (value ? '1' : '0') };
export const integer: Codec<number> = { read: number, write: (value) => String(Math.round(value)) };
export const seconds: Codec<number> = {     // in milliseconds
  read: (value) => { const time = number(value); return time === undefined ? undefined : time / 1000; },
  write: (value) => String(Math.round(value * 1000)),
};
export const share: Codec<number> = { read: fraction, write: (value) => String(toFraction(value)) }; // of 1, in thousandths of a percent
export const degrees: Codec<number> = { read: angle, write: (value) => String(toAngle(value)) };
export const length: Codec<number> = { read: readLength, write: (value) => String(toLength(value)) };
export const orIndefinite = (codec: Codec<number>): Codec<number | 'indefinite'> => ({
  read: (value) => (value === 'indefinite' ? value : codec.read(value)),
  write: (value) => (value === 'indefinite' ? value : codec.write(value)),
});
