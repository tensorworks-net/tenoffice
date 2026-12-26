// OpenDocument says how things look in attributes of a few elements: style:text-properties, style:paragraph-properties
// and so on. A list of codecs reads such an element into the model, and writes it from there; each looks after some of
// the attributes. What none looks after goes, as XML, into `extra`, but for what says nothing of use here.
import { entryOf, setEntry } from '../entries.ts';
import { elements, parseXml, serialize, xml, type XmlElement, type XmlNode } from '../package/xml.ts';
import { boolean, length, percent, toBoolean, toLength, toPercent, type Attributes, type Mutable, type Words } from './values.ts';

export interface Codec<P, R, W> {
  readonly names: readonly string[];       // attributes, and children
  read(attributes: Attributes, props: Mutable<P>, context: R, element: XmlElement): void;
  write(props: P, out: Record<string, string | undefined>, context: W, children: XmlNode[]): void;
}
export type Codecs<P, R, W> = readonly Codec<P, R, W>[];

// One attribute that is one property.
export const property = <P, K extends keyof P, R, W>(
  name: string, key: K, read: (text: string, context: R, attributes: Attributes) => P[K] | undefined, write: (value: NonNullable<P[K]>, context: W) => string | undefined,
): Codec<P, R, W> => ({
  names: [name],
  read(attributes, props, context) {
    const text = entryOf(attributes, name), value = text === undefined ? undefined : read(text, context, attributes);
    if (value !== undefined) props[key] = value;
  },
  write(props, out, context) {
    const value = props[key];
    if (value !== undefined && value !== null) setEntry(out, name, write(value, context));
  },
});

type KeysOf<P, V> = { [K in keyof P]-?: NonNullable<P[K]> extends V ? K : never }[keyof P];

// One attribute that is one property, by the kind of value it has.
const simple = <P, V, R, W>(name: string, key: KeysOf<P, V>, read: (text: string) => V | undefined, write: (value: V) => string | undefined): Codec<P, R, W> =>
  property<P, KeysOf<P, V>, R, W>(name, key, (text) => read(text) as P[KeysOf<P, V>] | undefined, (value) => write(value as V));

export const lengthOf = <P, R, W>(name: string, key: KeysOf<P, number>): Codec<P, R, W> => simple(name, key, length, toLength);
export const percentOf = <P, R, W>(name: string, key: KeysOf<P, number>): Codec<P, R, W> => simple(name, key, percent, toPercent);
export const flagOf = <P, R, W>(name: string, key: KeysOf<P, boolean>): Codec<P, R, W> => simple(name, key, boolean, toBoolean);
export const wordOf = <P, V extends string | number, R, W>(name: string, key: KeysOf<P, V>, table: Words<V>): Codec<P, R, W> =>
  simple(name, key, (text) => table.read(text), (value) => table.write(value));
// Two values said by two words: bold and normal.
export const either = <P, R, W>(name: string, key: KeysOf<P, boolean>, yes: string, no: string): Codec<P, R, W> =>
  simple<P, boolean, R, W>(name, key, (text) => (text === yes ? true : text === no ? false : undefined), (value) => (value ? yes : no));

export interface Noise {
  readonly names: ReadonlySet<string>;     // never worth keeping
  readonly hollow?: ReadonlySet<string>;   // children: not when there is nothing in them
  readonly usual: Readonly<Record<string, readonly string[]>>; // not when they say this: it is so without them, or a property has it
}

// Reads the attributes of an element. `P` has an `extra` for the rest.
export function readProps<P extends { readonly extra?: string }, R, W>(element: XmlElement | undefined, codecs: Codecs<P, R, W>, context: R, noise: Noise): P {
  const props = {} as Mutable<P>;
  if (!element) return props;
  const { attributes } = element;
  for (const codec of codecs) codec.read(attributes, props, context, element);
  const known = namesOf(codecs);
  let rest: Record<string, string> | undefined;
  for (const name in attributes) {
    if (known.has(name) || noise.names.has(name) || name.startsWith('xmlns') || entryOf(noise.usual, name)?.includes(entryOf(attributes, name)!)) continue;
    setEntry(rest ??= {}, name, entryOf(attributes, name)!);
  }
  const children = [...elements(element)].filter((inner) => !known.has(inner.name) && !noise.names.has(inner.name) && !(noise.hollow?.has(inner.name) && isHollow(inner)));
  if (rest || children.length) props.extra = serialize(xml(element.name, rest, children));
  return props;
}

export const isHollow = ({ attributes, children }: XmlElement): boolean => !children.length && !Object.keys(attributes).length;

// An element with these properties, or nothing if they say nothing that it could say.
export function writeProps<P extends { readonly extra?: string }, R, W>(name: string, props: P | undefined, codecs: Codecs<P, R, W>, context: W): XmlElement | undefined {
  if (!props) return undefined;
  const out: Record<string, string | undefined> = {}, children: XmlNode[] = [];
  for (const codec of codecs) codec.write(props, out, context, children);
  const kept = keptElement(props.extra, name);
  const element = xml(name, { ...kept?.attributes, ...definedOnly(out) }, children, kept?.children);
  return Object.keys(element.attributes).length || element.children.length ? element : undefined;
}

const names = new WeakMap<object, ReadonlySet<string>>();
function namesOf(codecs: Codecs<never, never, never>): ReadonlySet<string> {
  let result = names.get(codecs);
  if (!result) names.set(codecs, (result = new Set(codecs.flatMap((codec) => codec.names))));
  return result;
}

const definedOnly = (attributes: Record<string, string | undefined>): Record<string, string> =>
  Object.fromEntries(Object.entries(attributes).filter((entry): entry is [string, string] => entry[1] !== undefined));

// What was kept of an element, from an `extra` that may have more in it, or come from another format.
export function keptElement(extra: string | undefined, name: string): XmlElement | undefined {
  if (!extra?.includes(`<${name}`)) return undefined;
  for (const element of elements(parseXml(`<kept>${extra}</kept>`), name)) return element;
  return undefined;
}
