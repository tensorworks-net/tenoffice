// Reading and writing with one table. A `Codec` turns an element into a value and back; a `Field` does it for some of
// the properties of an object and the children they are kept in. `struct` puts fields together in the order the schema
// wants them, so a table such as
//
//   struct<Marker>(f('c:symbol', 'symbol', choice({…})), f('c:size', 'size', number), LOOK)
//
// is both the reader and the writer of a marker, and what one understands the other writes.
import { keepXml, restoreXml, type ReadContext, type WriteContext } from '../../drawing/ooxml/context.ts';
import { words } from '../../drawing/ooxml/values.ts';
import { entryOf } from '../../entries.ts';
import type { Package } from '../../package/opc.ts';
import { attribute, child, elements, textContent, xml, type XmlElement, type XmlNode } from '../../package/xml.ts';
import type { Extra } from '../model.ts';

export interface Codec<T> {
  read(element: XmlElement, context: ReadContext): T | undefined;
  write(value: T, name: string, context: WriteContext): XmlElement | undefined;
}

export type Mutable<T> = { -readonly [K in keyof T]?: T[K] };

export interface Field<T> {
  readonly name: string;                 // of the element, to pick fields by
  readonly also?: string;                // another element it takes care of
  read(parent: XmlElement, into: Mutable<T>, context: ReadContext): void;
  write(from: T, context: WriteContext): readonly (XmlNode | undefined)[];
}

// ---- values in an attribute ----

const valued = <T>(read: (text: string) => T | undefined, write: (value: T) => string | number | boolean, missing?: T): Codec<T> => ({
  read: (element) => {
    const text = attribute(element, 'val');
    return text === undefined ? missing : read(text.trim());
  },
  write: (value, name) => xml(name, { val: write(value) }),
});

const YES = new Set(['1', 'true', 'on', 't']);
export const isYes = (text: string | undefined): boolean | undefined => (text === undefined ? undefined : YES.has(text.trim().toLowerCase()));

// Strict files write percentages with their sign.
export function parseNumber(text: string | undefined): number | undefined {
  const value = text === undefined ? NaN : Number(text.trim().replace(/%$/, '') || NaN);
  return Number.isFinite(value) ? value : undefined;
}

export const flag: Codec<boolean> = valued(isYes, (value) => value, true);
export const number: Codec<number> = valued(parseNumber, (value) => value);
export const whole: Codec<number> = valued(parseNumber, Math.round);
export const string: Codec<string> = valued((text) => text, (value) => value);

// The file's word for a value and ours. The first of several words for the same value is the one written.
export function choice<const T extends Readonly<Record<string, string>>>(table: T, missing?: T[keyof T]): Codec<T[keyof T]> {
  const { read, write } = words(table);
  return valued(read, (value) => write(value)!, missing);
}

// The text inside.
export const content: Codec<string> = {
  read: (element) => element.children.filter((node) => typeof node === 'string').join(''),
  write: (value, name) => xml(name, null, value),
};

// ---- objects ----

export function struct<T extends object>(...fields: readonly Field<T>[]): Codec<T> {
  return {
    read: (element, context) => readFields<T>(fields, element, context) as T,
    write: (value, name, context) => xml(name, null, writeFields(fields, value, context)),
  };
}

export function readFields<T>(fields: readonly Field<T>[], element: XmlElement, context: ReadContext): Mutable<T> {
  const value: Mutable<T> = {};
  for (const field of fields) field.read(element, value, context);
  return value;
}

export const writeFields = <T>(fields: readonly Field<T>[], value: T, context: WriteContext): (XmlNode | undefined)[] =>
  fields.flatMap((field) => field.write(value, context));

// Makes the fields of one type: `const f = fieldsOf<Marker>()`, then f(element, property, codec). `required` is written
// where the value is absent, because the schema wants the element.
export const fieldsOf = <T extends object>() =>
  <K extends keyof T & string>(name: string, key: K, codec: Codec<NonNullable<T[K]>>, required?: NonNullable<T[K]>): Field<T> => ({
    name,
    read(parent, into, context) {
      const element = child(parent, name);
      const value = element && codec.read(element, context);
      if (value !== undefined) into[key] = value;
    },
    write(from, context) {
      const value = from[key] ?? required;
      return value === undefined ? [] : [codec.write(value as NonNullable<T[K]>, name, context)];
    },
  });

// Something that is on or off, where a missing element means on: so the schema's defaults have it, and Office goes by them.
// Only in files of Office 2007, which leaves out what is off, it means off. The model says when it is on, and the writer
// says either.
export const switchOf = <T extends object>() =>
  <K extends keyof T & string>(name: string, key: K & (boolean extends T[K] ? K : never)): Field<T> => ({
    name,
    read(parent, into, context) {
      if (isOn(child(parent, name), context)) into[key] = true as T[K & (boolean extends T[K] ? K : never)];
    },
    write: (from) => [xml(name, { val: from[key] === true })],
  });

export const isOn = (element: XmlElement | undefined, context: ReadContext): boolean =>
  (element ? isYes(attribute(element, 'val')) ?? true : !isOffice2007(context));

// What Office 2007 takes a missing element for, where that is not what the schema says and the model takes it for.
export const missing2007 = <T extends object, K extends keyof T>(field: Field<T>, key: K, value: NonNullable<T[K]>): Field<T> => ({
  ...field,
  read(parent, into, context) {
    if (child(parent, field.name) || !isOffice2007(context)) field.read(parent, into, context);
    else into[key] = value;
  },
});

const written2007 = new WeakMap<Package, boolean>();

// The small packages in binary files do not say who wrote them. All later versions say whether the corners are round.
function isOffice2007({ package: source, within: [chart = ''] = [] }: ReadContext): boolean {
  let known = written2007.get(source);
  if (known === undefined) {
    const properties = source.related('', 'extended-properties') ?? '/docProps/app.xml';
    known = chart.startsWith('/drs/') ? !child(source.xml(chart), 'c:roundedCorners') : textContent(child(source.xml(properties), 'ep:AppVersion')).trim().startsWith('12.');
    written2007.set(source, known);
  }
  return known;
}

// A child whose children are properties of the same object.
export const within = <T>(name: string, fields: readonly Field<T>[], always = false): Field<T> => ({
  name,
  read(parent, into, context) {
    const element = child(parent, name);
    if (element) for (const field of fields) field.read(element, into, context);
  },
  write(from, context) {
    const children = writeFields(fields, from, context).filter((node) => node !== undefined);
    return children.length || always ? [xml(name, null, children)] : [];
  },
});

type Item<L> = NonNullable<L> extends readonly (infer V)[] ? V : never;
type Entry<R> = NonNullable<R> extends Readonly<Record<number, infer V>> ? V : never;

// Children of the same name, as a list.
export const listOf = <T extends object>() =>
  <K extends keyof T & string>(name: string, key: K, codec: Codec<Item<T[K]>>): Field<T> => ({
    name,
    read(parent, into, context) {
      const values = [...elements(parent, name)].map((element) => codec.read(element, context)).filter((value) => value !== undefined);
      if (values.length) into[key] = values as T[K];
    },
    write: (from, context) => ((from[key] as readonly Item<T[K]>[] | undefined) ?? []).map((value) => codec.write(value, name, context)),
  });

// Children that say which point they are for, as a record by that number.
export const byIndex = <T extends object>() =>
  <K extends keyof T & string>(name: string, key: K, codec: Codec<Entry<T[K]>>, index = 'c:idx'): Field<T> => ({
    name,
    read(parent, into, context) {
      const values: Record<number, Entry<T[K]>> = {};
      for (const element of elements(parent, name)) {
        const at = parseNumber(attribute(child(element, index), 'val'));
        const value = at === undefined || at < 0 ? undefined : codec.read(element, context);
        if (value !== undefined) values[at!] = value;
      }
      if (Object.keys(values).length) into[key] = values as T[K];
    },
    write: (from, context) => Object.entries((from[key] as Readonly<Record<number, Entry<T[K]>>> | undefined) ?? {}).map(([at, value]) => {
      const element = codec.write(value, name, context);
      return element && { ...element, children: [xml(index, { val: at }), ...element.children] };
    }),
  });

// ---- what is not modeled ----

type WithExtra = { readonly extra?: Extra };

function addExtra<T extends WithExtra>(into: Mutable<T>, key: string, raw: string): void {
  if (raw) into.extra = { ...into.extra, [key]: (entryOf(into.extra, key) ?? '') + raw } as T['extra'];
}

// A child that is kept as it is.
export const kept = <T extends WithExtra>(name: string): Field<T> => ({
  name,
  read(parent, into, context) {
    for (const element of elements(parent, name)) addExtra(into, name, keepXml(element, context));
  },
  write(from, context) {
    const kept = entryOf(from.extra, name);
    return kept ? [{ raw: restoreXml(kept, context) }] : [];
  },
});

// The list of extensions. Some hold things of the model, by the extension's uri; the rest is kept by its uri, after a
// prefix where one object of the model comes from two elements that each have a list.
export function extensions<T extends WithExtra>(known: Readonly<Record<string, readonly Field<T>[]>> = {}, name = 'c:extLst', prefix = ''): Field<T> {
  const item = name.replace('extLst', 'ext');
  return {
    name,
    read(parent, into, context) {
      for (const extension of elements(child(parent, name), item)) {
        const uri = attribute(extension, 'uri') ?? '';
        const fields = entryOf(known, uri) ?? [];
        for (const field of fields) field.read(extension, into, context);
        const names = new Set(fields.flatMap(({ name: own, also = own }) => [own, also]));
        for (const element of elements(extension)) if (!names.has(element.name)) addExtra(into, prefix + uri, keepXml(element, context));
      }
    },
    write(from, context) {
      const others = Object.keys(from.extra ?? {}).filter((key) => key.startsWith(`${prefix}{`)).map((key) => key.slice(prefix.length));
      const items = [...new Set([...Object.keys(known), ...others])].map((uri) => {
        const raw = entryOf(from.extra, prefix + uri);
        const children = [...writeFields(entryOf(known, uri) ?? [], from, context), raw === undefined ? undefined : { raw: restoreXml(raw, context) }].filter((node) => node !== undefined);
        return children.length ? xml(item, { uri }, children) : undefined;
      }).filter((node) => node !== undefined);
      return items.length ? [xml(name, null, items)] : [];
    },
  };
}
