// What a document may consist of, as data: whether a value that somebody else sends belongs where it is to go. A schema is
// written for a type of the model and has to name everything in it, or it does not compile: `shape<Frame>({ x: must(number),
// …, rotation: number })`. Whatever is not `must` may be absent. What a schema does not know is let through, for a
// document may have more in it than this version knows of; nothing here reads it then.
import { entryOf, isPlainObject } from '../entries.ts';

export interface AnySchema {
  fits(value: unknown): boolean;
  at?(key: string): AnySchema | undefined;          // what is at a property, or as '*' in a list
  readonly needed?: true;                           // it cannot be taken away
}
export interface Schema<T> extends AnySchema {
  readonly of?: (value: T) => T;                    // never there: it makes schemas of different types different
}
export type Needed<T> = Schema<T> & { readonly needed: true };
export type Props<T> = { readonly [K in keyof T]-?: Pick<Partial<T>, K> extends Pick<T, K> ? Schema<Exclude<T[K], undefined>> : Needed<T[K]> };

// ---- plain values ----

const leaf = <T>(fits: (value: unknown) => boolean): Schema<T> => ({ fits });
export const text = leaf<string>((value) => typeof value === 'string');
export const flag = leaf<boolean>((value) => typeof value === 'boolean');
export const yes = leaf<true>((value) => value === true);
export const nothing = leaf<null>((value) => value === null);
export const hole = leaf<undefined>((value) => value === undefined); // in lists that have such
export const anything = leaf<unknown>(() => true);
export const bytes = leaf<Uint8Array>((value) => value instanceof Uint8Array);
export const numberIn = (from: number, to: number): Schema<number> => leaf((value) => typeof value === 'number' && value >= from && value <= to);
export const wholeIn = (from: number, to: number): Schema<number> => leaf((value) => Number.isInteger(value) && (value as number) >= from && (value as number) <= to);
export function one<const T extends string | false>(...names: readonly T[]): Schema<T> {
  const known = new Set<unknown>(names);
  return leaf((value) => known.has(value));
}
export const textLike = (test: (value: string) => boolean): Schema<string> => leaf((value) => typeof value === 'string' && test(value));

// ---- what consists of others ----

export const must = <T>(schema: Schema<T>): Needed<T> => ({ ...schema, needed: true });

function having(props: Readonly<Record<string, AnySchema>>): AnySchema {
  const all = Object.entries(props);
  return {
    fits: (value) => isPlainObject(value) && all.every(([key, schema]) => { const own = entryOf(value as Record<string, unknown>, key); return own === undefined ? !schema.needed : schema.fits(own); }),
    at: (key) => entryOf(props, key),
  };
}
export const shape = <T>(props: Props<T>): Schema<T> => having(props);
// The same with everything in it absent, if need be.
export const partly = <T>(props: Props<T>): Schema<Partial<T>> =>
  having(Object.fromEntries(Object.entries<AnySchema>(props).map(([key, { needed: _, ...schema }]) => [key, schema])));

export const list = <T>(of: Schema<T>): Schema<readonly T[]> => ({ fits: (value) => Array.isArray(value) && value.every((item) => of.fits(item)), at: (key) => (key === '*' ? of : undefined) });

// So many, and each what it has to be there: nothing goes in or out one by one.
const NEVER: AnySchema = { fits: () => false, needed: true };
export const tuple = <const T extends readonly unknown[]>(...of: { readonly [I in keyof T]: Schema<T[I]> }): Schema<T> =>
  ({ fits: (value) => Array.isArray(value) && value.length === of.length && value.every((item, i) => of[i]!.fits(item)), at: () => NEVER });

// Things by names from outside, or by numbers.
export const named = <T>(of: Schema<T>): Schema<Readonly<Record<string, T>>> => ({ fits: (value) => isPlainObject(value) && Object.values(value).every((item) => item === undefined || of.fits(item)), at: () => of });
const isIndex = (key: string): boolean => /^\d{1,9}$/.test(key);
export const numbered = <T>(of: Schema<T>): Schema<Readonly<Record<number, T>>> =>
  ({ fits: (value) => named(of).fits(value) && Object.keys(value as object).every(isIndex), at: (key) => (isIndex(key) ? of : NEVER) });
export const each = <K extends string, S>(names: readonly K[], schema: S): Readonly<Record<K, S>> => Object.fromEntries(names.map((name) => [name, schema])) as Record<K, S>;

// One of several. Where it cannot be told of which one a property is, a value has to do for all that have it: so what says
// which one it is, such as the `type` of a fill, is never changed by itself.
export function either<T extends readonly unknown[]>(...of: { readonly [I in keyof T]: Schema<T[I]> }): Schema<T[number]> {
  const all: readonly AnySchema[] = of;
  return { fits: (value) => all.some((schema) => schema.fits(value)), at: (key) => { const found = [...new Set(all.flatMap((schema) => schema.at?.(key) ?? []))]; return found.length > 1 ? every(found) : found[0]; } };
}
const every = (all: readonly AnySchema[]): AnySchema => ({
  fits: (value) => all.every((schema) => schema.fits(value)),
  at: (key) => { const found = [...new Set(all.flatMap((schema) => schema.at?.(key) ?? []))]; return found.length > 1 ? every(found) : found[0]; },
  ...(all.some(({ needed }) => needed) && { needed: true }),
});

// For what has things of its own kind in it.
export function later<T>(schema: () => Schema<T>): Schema<T> {
  return { fits: (value) => schema().fits(value), at: (key) => schema().at?.(key) };
}

// Whether a value belongs at a place. undefined: whether what is there may be taken away.
export function fitsAt(schema: AnySchema, place: readonly string[], value: unknown): boolean {
  let here: AnySchema | undefined = schema;
  for (const key of place) if (!(here = here.at?.(key))) return true;
  return value === undefined ? !here.needed : here.fits(value);
}
