// WordprocessingML says what things look like in elements such as w:rPr, w:pPr or w:tblPr, which are lists of small
// elements of one property each. A `Codecs` table lists those in the order the schema wants, each with how to read it
// into the model and write it from there. Whatever a table does not list, or lists as `null`, is kept in `extra`.
import { entryOf } from '../../core/entries.ts';
import { elements, isElement, xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import { keepRaw, restoreRaw, type ReadContext, type WriteContext } from './context.ts';
import { NONE } from './flow.ts';

export type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export interface Codec<P> {
  read(element: XmlElement, props: Mutable<P>, context: ReadContext): void;
  write(props: P, name: string, context: WriteContext): XmlNode | undefined;
}
// By the name of the element. The entry '*' is where elements go that the table does not know.
export type Codecs<P> = Readonly<Record<string, Codec<P> | null>>;

type KeysOf<P, V> = { [K in keyof P]-?: NonNullable<P[K]> extends V ? K : never }[keyof P];

// A property that is the whole of its element.
export function property<P, K extends keyof P>(
  key: K,
  read: (element: XmlElement, context: ReadContext) => P[K] | undefined,
  write: (value: NonNullable<P[K]>, name: string, context: WriteContext) => XmlNode | undefined,
): Codec<P> {
  return {
    read(element, props, context) {
      const value = read(element, context);
      if (value !== undefined && !isNothing(value)) (props as Mutable<P>)[key] = value;
    },
    write(props, name, context) {
      const value = props[key];
      return value === undefined || value === null ? undefined : write(value, name, context);
    },
  };
}

// What says nothing, <w:rPr/>, is as good as not there.
const isNothing = (value: unknown): boolean => typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === 0;

const OFF = new Set(['0', 'false', 'off']);
export const isOn = (value: string | undefined): boolean => value === undefined || !OFF.has(value);
export const optionalOn = (value: string | undefined): boolean | undefined => (value === undefined ? undefined : !OFF.has(value));

// <w:b/>, <w:b w:val="0"/>
export const flag = <P>(key: KeysOf<P, boolean>): Codec<P> =>
  property<P, KeysOf<P, boolean>>(key, (element) => isOn(element.attributes['w:val']) as P[KeysOf<P, boolean>], (value, name) => writeFlag(name, value as boolean));
export const writeFlag = (name: string, on: boolean): XmlElement => xml(name, on ? null : { 'w:val': 0 });

// <w:name w:val="…"/> with a value converted both ways.
export const value = <P, K extends keyof P>(
  key: K, read: (text: string) => P[K] | undefined, write: (value: NonNullable<P[K]>) => string | number | undefined,
): Codec<P> => property<P, K>(key, (element) => {
    const text = element.attributes['w:val'];
    return text === undefined ? undefined : read(text);
  }, (inner, name) => {
    const text = write(inner);
    return text === undefined ? undefined : xml(name, { 'w:val': text });
  });
export const text = <P>(key: KeysOf<P, string>): Codec<P> => value<P, KeysOf<P, string>>(key, (inner) => inner as P[KeysOf<P, string>], (inner) => inner as string);

// Words of the file and what the model calls them. The first word for a meaning is the one that is written.
export interface Words<T extends string> {
  read(word: string | undefined): T | undefined;
  write(meaning: T | undefined): string | undefined;
  readonly entries: readonly (readonly [word: string, meaning: T])[];
}
export function words<T extends string>(table: Readonly<Record<string, T>>): Words<T> {
  const back = new Map<T, string>();
  for (const word in table) if (!back.has(entryOf(table, word)!)) back.set(entryOf(table, word)!, word);
  return {
    read: (word) => (word === undefined ? undefined : entryOf(table, word)),
    write: (meaning) => (meaning === undefined ? undefined : back.get(meaning)),
    entries: Object.entries(table),
  };
}
export const word = <P, K extends keyof P>(key: K, table: Words<NonNullable<P[K]> & string>): Codec<P> =>
  value<P, K>(key, (inner) => table.read(inner) as P[K] | undefined, (inner) => table.write(inner as NonNullable<P[K]> & string));

export const ignored: Codec<unknown> = { read() {}, write: () => undefined };

// ---- whole properties elements ----

// The vocabularies of the standard, and of Word's shapes, that have their places in a file and are an error anywhere else.
export const STANDARD = /^(w|wp|wps|wpg|wpc|a|pic|c|dgm|v|o|m|r|mc):(?!AlternateContent$)/;

export function readProps<P extends { readonly extra?: string }>(element: XmlElement | undefined, codecs: Codecs<P>, context: ReadContext): P {
  const props = {} as Mutable<P>, kept: { readonly place: number; readonly xml: string }[] = [], place = placeIn(codecs as Codecs<never>);
  for (const child of once(element, codecs)) {
    const codec = entryOf(codecs, child.name);
    if (codec) codec.read(child, props, context);
    // The tables have all there is of the standard's own: anything else of that makes Word refuse the file.
    else if (codec === null || !STANDARD.test(child.name)) kept.push({ place: place(child), xml: keepRaw(child, context) });
  }
  const extra = kept.sort((a, b) => a.place - b.place).map(({ xml: text }) => text).join('');
  if (extra) (props as { extra?: string }).extra = (props.extra ?? '') + extra;
  return props;
}

// The same for text, of which most looks the same in a file: what an element says is read once, and is one object for all
// that say it. `kind` tells the tables apart.
export const sharedProps = <P extends { readonly extra?: string }>(kind: string, codecs: Codecs<P>) => (element: XmlElement | undefined, context: ReadContext): P =>
  (element ? context.known(element, `${kind} ${context.source}`, () => readProps(element, codecs, context)) : NONE as P);

// ---- elements that are there twice ----

// Word reads a file from front to back and sets properties as it meets them, so what is said twice is not wrong: the second
// adds to the first and replaces what both say. These do not count as twice, they are lists.
const LISTED: ReadonlySet<string> = new Set([
  'w:tab', 'w:col', 'w:headerReference', 'w:footerReference', 'w:tblStylePr', 'w:gridCol', 'w:lvl', 'w:lvlOverride', 'w:activeWritingStyle', 'w:attachedSchema', 'w:smartTagType', 'w:docVar',
  'w:listItem', 'w:listEntry', 'w:footnote', 'w:endnote', 'w:compatSetting', 'w:rsid', 'w:sig',
]);

function once(element: XmlElement | undefined, codecs: Codecs<never>): readonly XmlElement[] {
  const found: XmlElement[] = [];
  for (const child of elements(element)) {
    const twin = entryOf(codecs, child.name) === undefined || LISTED.has(child.name) ? -1 : found.findIndex(({ name }) => name === child.name);
    if (twin < 0) found.push(child);
    else found[twin] = merged(found[twin]!, child);
  }
  return found;
}

function merged(first: XmlElement, second: XmlElement): XmlElement {
  if (OFF.has(first.attributes['w:val'] ?? '') && !Object.keys(second.attributes).length) return second; // <w:b w:val="0"/><w:b/>
  const children = [...first.children];
  for (const child of second.children) {
    const twin = !isElement(child) || LISTED.has(child.name) ? -1 : children.findIndex((node) => isElement(node) && node.name === child.name);
    if (twin < 0) children.push(child);
    else children[twin] = merged(children[twin] as XmlElement, child as XmlElement);
  }
  return { name: first.name, attributes: { ...first.attributes, ...second.attributes }, children };
}

// The one child of that name, whatever the number of elements that say what it is.
export function single(parent: XmlElement | undefined, name: string): XmlElement | undefined {
  let found: XmlElement | undefined;
  if (parent) for (const node of parent.children) if (isElement(node) && node.name === name) found = found ? merged(found, node) : node;
  return found;
}

// Where the schema wants an element.
const places = new WeakMap<object, (node: XmlNode) => number>();
function placeIn(codecs: Codecs<never>): (node: XmlNode) => number {
  let place = places.get(codecs);
  if (!place) {
    const order = new Map(Object.keys(codecs).map((name, i) => [name, i])), unknown = order.get('*') ?? order.size;
    places.set(codecs, (place = (node) => (isElement(node) ? order.get(node.name) ?? unknown : unknown)));
  }
  return place;
}

// The children in the schema's order: what the table writes, `more` that the caller has, and what was kept.
export function writeChildren<P extends { readonly extra?: string }>(
  props: P, codecs: Codecs<P>, context: WriteContext, more: readonly (XmlElement | undefined)[] = [],
): XmlNode[] {
  const nodes: XmlNode[] = [];
  for (const name in codecs) {
    const node = entryOf(codecs, name)?.write(props, name, context);
    if (node !== undefined) nodes.push(node);
  }
  // Text from a locked canvas or a slide can have DrawingML properties saved for its next a:rPr or a:pPr.
  // Their containers cannot be children of the Word properties (fdo76249).
  const kept = props.extra ? restoreRaw(props.extra, context).filter((node) => !isElement(node) || !/^a:(rPr|pPr|defPPr)$/.test(node.name)) : [];
  const others = [...more.filter((node) => node !== undefined), ...kept];
  if (!others.length) return nodes;
  const place = placeIn(codecs as Codecs<never>);
  return [...nodes, ...others].sort((a, b) => place(a) - place(b));
}

export function writeProps<P extends { readonly extra?: string }>(
  name: string, props: P, codecs: Codecs<P>, context: WriteContext, more?: readonly (XmlElement | undefined)[],
): XmlElement | undefined {
  const children = writeChildren(props, codecs, context, more);
  return children.length ? xml(name, null, children) : undefined;
}
