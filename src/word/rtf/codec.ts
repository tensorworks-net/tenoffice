// Formatting properties and the control words that give them, as tables: a line to a property, by which it is read and
// written. What RTF says is absolute, so a word that switches something off is only written where it is needed.
import { setEntry } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { fromTwips } from '../../core/units.ts';
import type { ReadContext, WriteContext } from './context.ts';

export type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export type ReadWord<P> = (props: Mutable<P>, value: number | undefined, context: ReadContext) => void;
export interface Codec<P> {
  readonly words: Readonly<Record<string, ReadWord<P>>>;
  readonly write?: (props: P, context: WriteContext) => string;
}
type KeysOf<P, V> = { [K in keyof P]-?: V extends NonNullable<P[K]> ? K : NonNullable<P[K]> extends V ? K : never }[keyof P];

// \b, \b0
export const flag = <P>(key: KeysOf<P, boolean>, word: string): Codec<P> => ({
  words: { [word]: (props, value) => { setEntry(props as Record<PropertyKey, unknown>, key as string, value !== 0); } },
  write: (props) => (props[key] === undefined ? '' : `\\${word}${props[key] ? '' : '0'}`),
});

// One word for yes and another for no, either of which may not exist.
export const pair = <P>(key: KeysOf<P, boolean>, yes: string | undefined, no?: string): Codec<P> => ({
  words: {
    ...(yes && { [yes]: (props: Mutable<P>, value: number | undefined) => { setEntry(props as Record<PropertyKey, unknown>, key as string, value !== 0); } }),
    ...(no && { [no]: (props: Mutable<P>) => { setEntry(props as Record<PropertyKey, unknown>, key as string, false); } }),
  },
  write: (props) => {
    const word = props[key] === undefined ? undefined : props[key] ? yes : no;
    return word ? `\\${word}` : '';
  },
});

// A number of twips, or of other parts of a point.
export const measure = <P>(key: KeysOf<P, number>, word: string, parts = 20): Codec<P> => ({
  words: { [word]: (props, value = 0) => { setEntry(props as Record<PropertyKey, unknown>, key as string, value / parts); } },
  write: (props) => (typeof props[key] === 'number' ? `\\${word}${Math.round((props[key] as number) * parts)}` : ''),
});

// One of several values, each with a word. Words that were given the same value are only read, but for the first.
export function oneOf<P, K extends keyof P>(key: K, values: Readonly<Record<string, NonNullable<P[K]>>>): Codec<P> {
  const entries = Object.entries(values);
  return {
    words: Object.fromEntries(entries.map(([word, value]): [string, ReadWord<P>] => [word, (props) => { (props as Mutable<P>)[key] = value; }])),
    write: (props) => {
      const now = props[key], found = now === undefined ? undefined : entries.find(([, value]) => value === now || (typeof value === 'object' && equal(value, now)));
      return found ? `\\${found[0]}` : '';
    },
  };
}

export const reading = <P>(words: Codec<P>['words']): Codec<P> => ({ words });

export const wordsOf = <P>(codecs: readonly Codec<P>[]): ReadonlyMap<string, ReadWord<P>> => new Map(codecs.flatMap(({ words }) => Object.entries(words)));

export function writeProps<P>(props: P, codecs: readonly Codec<P>[], context: WriteContext): string {
  let out = '';
  for (const { write } of codecs) if (write) out += write(props, context);
  return out;
}

export const twipsOf = (points: number): number => fromTwips(points);
