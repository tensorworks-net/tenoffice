// What the values of a document have to be like, for `EditorOptions.fits`: a table of its properties, which TypeScript holds
// to the model. One that is missing here, is of another kind or need not be there does not compile. Those that are true or
// false are left out, for nothing goes wrong by them, and so is what no table knows: it may come from a later version.
import { entryOf, setEntry } from '../../entries.ts';
import { readKept } from '../../package/kept.ts';
import { isRichText } from '../../text/text.ts';
import { isPlainObject } from '../change.ts';
import type { Place } from '../check.ts';

export interface Shape<T = never> {
  readonly is: (value: unknown) => boolean;
  readonly at?: (key: string) => Shape | undefined; // what belongs at one of its properties, or at '*' for its elements. None: anything
  readonly takes?: (value: T) => void;              // never there: it makes a shape that takes too little no shape of T
}

export const fitsIn = (root: Shape) => (place: Place, value: unknown): boolean => {
  let shape: Shape | undefined = root;
  for (const key of place) if (!(shape = shape.at?.(key))) return true;
  return shape.is(value);
};

// ---- values ----

const shape = <T>(is: (value: unknown) => boolean, at?: Shape['at']): Shape<T> => ({ is, ...(at && { at }) });

export const TEXT: Shape<string> & Written = { is: (value) => typeof value === 'string', isWritten: true };
// One of the words that programs have tables for. It may be a new one, but none that is in every object, such as `constructor`.
export const WORD = shape<string>((value) => typeof value === 'string' && /^\w+$/.test(value) && !(value in {}));
export const BYTES = shape<Uint8Array>((value) => value instanceof Uint8Array);
export const NEVER = shape<never>(() => false); // it cannot be set by itself
export const between = (low: number, high: number): Shape<number> => shape((value) => typeof value === 'number' && value >= low && value <= high);
export const whole = (low: number, high: number): Shape<number> => shape((value) => Number.isInteger(value) && between(low, high).is(value)); // what is counted
export const only = <const T>(...values: readonly T[]): Shape<T> => shape((value) => values.includes(value as T));

// XML that is kept has to be whole: any number of elements, or one.
export const XML = shape<string>((value) => typeof value === 'string' && readKept(value) !== undefined);
export const ELEMENT = shape<string>((value) => typeof value === 'string' && readKept(value)?.length === 1);

// ---- of parts ----

// Whichever of several it is.
export const either = <T extends readonly unknown[]>(...shapes: { readonly [I in keyof T]: Shape<T[I]> }): Shape<T[number]> =>
  shape((value) => shapes.some(({ is }) => is(value)), (key) => every(shapes as readonly Shape[], key));
export const both = <A, B>(one: Shape<A>, other: Shape<B>): Shape<A & B> => shape((value) => one.is(value) && other.is(value), (key) => every([one, other], key));

// Which of them something is cannot be told by its place. So what is put there has to suit all that have such a property.
function every(shapes: readonly Shape[], key: string): Shape | undefined {
  const found = shapes.flatMap(({ at }) => at?.(key) ?? []);
  return found.length < 2 ? found[0] : shape((value) => found.every(({ is }) => is(value)), (key) => every(found, key));
}

// So many things in this order, such as a point. It is one value: nobody puts another element in it, or takes one away.
export const tupleOf = <const T extends readonly unknown[]>(...items: { readonly [I in keyof T]: Shape<T[I]> }): Shape<T> =>
  shape((value) => Array.isArray(value) && value.length === items.length && items.every(({ is }, i) => is(value[i])), (key) => (key === '*' ? NEVER : undefined));

const maybe = ({ is, at }: Shape): Shape => shape((value) => value === undefined || is(value), at);

// Any of its elements can also be taken away, which is asked as undefined.
export const listOf = <T>(item: Shape<T>): Shape<readonly T[]> => {
  const element = maybe(item);
  return shape((value) => Array.isArray(value) && value.every(item.is), (key) => (key === '*' ? element : undefined));
};

// What has `blocks` is a text to everybody, and nothing else.
const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => isPlainObject(value) && !isRichText(value);

// By any names, or numbers.
export const recordOf = <T>(item: Shape<T>): Shape<{ readonly [key: string]: T | undefined } | { readonly [key: number]: T | undefined }> => {
  const entry = maybe(item);
  return shape((value) => isObject(value) && Object.values(value).every(entry.is), () => entry);
};

type Optional<T> = { [K in keyof T]-?: object extends Pick<T, K> ? K : never }[keyof T];
type Shapes<T> = { readonly [K in keyof T as Exclude<T[K], undefined> extends boolean ? never : K]-?: unknown extends T[K] ? Shape : ShapeOf<Exclude<T[K], undefined>> };
// What people write can be anything. Where the model has a few words, TEXT does not compile, but WORD does, or `only` of them.
interface Written { readonly isWritten: true }
type ShapeOf<T> = Shape<T> & (string extends T ? unknown : { readonly isWritten?: never });

// The properties that have to be there, those that may, and what belongs at any other name if that can be said.
export function objectOf<T>(needed: Shapes<Omit<T, Optional<T>>>, others: Shapes<Pick<T, Optional<T>>>, rest?: Shape): Shape<T> {
  const parts: Record<string, Shape> = { ...needed as Record<string, Shape> };
  for (const [key, part] of Object.entries(others as Record<string, Shape>)) setEntry(parts, key, maybe(part));
  const entries = Object.entries(parts), any = rest && maybe(rest);
  return shape((value) => isObject(value) && entries.every(([key, { is }]) => is(entryOf(value, key))) && (!any || Object.entries(value).every(([key, one]) => Object.hasOwn(parts, key) || any.is(one))),
    (key) => entryOf(parts, key) ?? any);
}

// One that says what it is by which of the first it has, such as a color: at least one is there, and none can be taken away.
type Each<T, K> = T extends unknown ? (K extends keyof T ? Exclude<T[K], undefined> : never) : never;
type Needed<T> = T extends unknown ? Exclude<keyof T, Optional<T>> : never;
type Others<T> = T extends unknown ? Optional<T> : never;
export const oneOf = <T>(first: { readonly [K in Needed<T>]: Shape<Each<T, K>> }, others: { readonly [K in Others<T>]: Shape<Each<T, K>> }): Shape<T> => {
  const needed = Object.entries(first as Record<string, Shape>), parts: Record<string, Shape> = Object.fromEntries([...needed, ...Object.entries(others as Record<string, Shape>)]);
  const entries = Object.entries(parts).map(([key, part]) => [key, maybe(part).is] as const);
  return shape((value) => isObject(value) && needed.some(([key]) => Object.hasOwn(value, key)) && entries.every(([key, is]) => is(entryOf(value, key))),
    (key) => (Object.hasOwn(first, key) ? entryOf(parts, key) : Object.hasOwn(others, key) ? maybe(entryOf(parts, key)!) : undefined));
};

// Things that say by their `type` what they are, which cannot be changed without the rest.
export type OfType<T, K> = T extends { readonly type: infer U } ? (K extends U ? Omit<T, 'type' | 'block'> : never) : never;
export const byType = <T extends { readonly type: string }>(kinds: { readonly [K in T['type']]: Shape<OfType<T, K>> }): Shape<T> => {
  const shapes = kinds as unknown as Record<string, Shape>, all = Object.values(shapes);
  return shape((value) => isPlainObject(value) && !!entryOf(shapes, String((value as T).type))?.is(value), (key) => (key === 'type' ? NEVER : every(all, key)));
};

// For what is within itself.
export const later = <T>(of: () => Shape<T>): Shape<T> => shape((value) => of().is(value), (key) => of().at?.(key));
