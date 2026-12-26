// SpreadsheetML is mostly attributes that stand for properties, so most of it is read and written from tables:
//
//   const PRINT: Fields<PageSetup> = { gridLines: ['gridLines', flag], paper: ['paperSize', number] };
//   readFields(element, PRINT)      { gridLines: true }
//   writeFields(page, PRINT)        { gridLines: '1' }
//
// What a table does not name is left over: extra.ts keeps that.
import type { Color, ColorBase, ThemeColorName } from '../../core/color.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { xml, type XmlElement } from '../../core/package/xml.ts';

// Undefined, either way, is what need not be said: a default, or something that cannot be read.
export interface Codec<T> {
  read(text: string): T | undefined;
  write(value: T): string | undefined;
}
export type Fields<T> = { readonly [K in keyof T]?: readonly [attribute: string, codec: Codec<NonNullable<T[K]>>] };

export const isYes = (text: string | undefined): boolean => text === '1' || text === 'true' || text === 'on';

export const flag: Codec<boolean> = { read: (text) => isYes(text) || undefined, write: (value) => (value ? '1' : undefined) };
export const flagOn: Codec<boolean> = { read: (text) => (isYes(text) ? undefined : false), write: (value) => (value ? undefined : '0') }; // yes unless it says no
export const number: Codec<number> = {
  read: (text) => (text.trim() === '' || !Number.isFinite(Number(text)) ? undefined : Number(text) + 0), // no -0
  write: (value) => (Number.isFinite(value) ? String(value) : undefined),
};
export const integer: Codec<number> = { read: number.read, write: (value) => number.write(Math.round(value)) };
export const percent: Codec<number> = {
  read: (text) => {
    const value = number.read(text);
    return value === undefined ? undefined : value / 100;
  },
  write: (value) => integer.write(value * 100),
};
export const text: Codec<string> = { read: unescape, write: escapeInline };
// Whole columns and rows are 'B:B' and '2:9' in the model and in formulas, but 'B1:B1048576' and 'A2:XFD9' in attributes.
export const refs = {
  read: (text: string): string =>
    (text.includes('1048576') || text.includes('XFD')
      ? text
        .replace(/(?<!\S)([A-Z]{1,3})1:([A-Z]{1,3})1048576(?!\S)/g, '$1:$2')
        .replace(/(?<!\S)A(\d+):XFD(\d+)(?!\S)/g, '$1:$2')
      : text),
  write: (text: string): string =>
    text
      .replace(/(?<!\S)([A-Z]{1,3}):([A-Z]{1,3})(?!\S)/g, '$11:$21048576')
      .replace(/(?<!\S)(\d+):(\d+)(?!\S)/g, 'A$1:XFD$2'),
};
export const plain: Codec<string> = { read: (value) => value || undefined, write: (value) => value };

export const unless = <T>(codec: Codec<T>, usual: T): Codec<T> => ({
  read: (value) => { const result = codec.read(value); return result === usual ? undefined : result; },
  write: (value) => (value === usual ? undefined : codec.write(value)),
});
// One of some words: the file's, and the model's if they differ.
export function words<const W extends string>(list: readonly W[], theirs?: Readonly<Partial<Record<W, string>>>): Codec<W> {
  const write = (word: W): string => theirs?.[word] ?? word, read = new Map(list.map((word) => [write(word), word]));
  return { read: (value) => read.get(value), write };
}

export function readFields<T>(element: XmlElement | undefined, fields: Fields<T>): Partial<T> {
  const result: Partial<Record<keyof T, unknown>> = {};
  if (element) {
    for (const key in fields) {
      const [name, codec] = fields[key]!, value = entryOf(element.attributes, name);
      const read = value === undefined ? undefined : codec.read(value);
      if (read !== undefined) result[key] = read;
    }
  }
  return result as Partial<T>;
}

export function writeFields<T>(value: Partial<T>, fields: Fields<T>): Record<string, string | undefined> {
  const result: Record<string, string | undefined> = {};
  for (const key in fields) {
    const [name, codec] = fields[key]!, own = value[key];
    if (own !== undefined && own !== null) setEntry(result, name, codec.write(own as never));
  }
  return result;
}

// The attributes that tables know.
export const attributesOf = (...tables: readonly Readonly<Record<string, readonly [string, unknown] | undefined>>[]): string[] =>
  tables.flatMap((table) => Object.values(table).map((field) => field![0]));

// ---- text ----

// Characters that XML cannot hold (halves of a pair among them) are written _x000D_ (ST_Xstring), and so is the _ of what
// only looks like that.
export function unescape(value: string): string {
  return value.includes('_x')
    ? value.replace(/_x([\da-fA-F]{4})_/g, (_, code: string) => String.fromCharCode(parseInt(code, 16)))
    : value;
}

export function escape(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(
    /_(?=x[\da-fA-F]{4}_)|[\0-\x08\x0b-\x1f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,
    (char) => `_x${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`,
  );
}

// In attributes, where parsers make spaces of them, Excel writes line breaks and tabs like that too.
export function escapeInline(value: string): string {
  return escape(value).replace(/[\t\n]/g, (char) => (char === '\n' ? '_x000a_' : '_x0009_'));
}

// Like Excel, for some readers take away the spaces at the ends of a text that does not say this.
export const needsSpace = (value: string): boolean => /^\s|\s$/.test(value);
export const textElement = (name: string, value: string): XmlElement =>
  xml(name, needsSpace(value) ? { 'xml:space': 'preserve' } : null, escape(value));

// ---- colors ----

// The first two of each pair change places between files and what Excel's own list says.
export const THEME_COLORS: readonly ThemeColorName[] = [
  'lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink',
];

export function readColor(element: XmlElement | undefined): Color | undefined {
  if (!element) return undefined;
  const { rgb, theme, indexed, auto, tint } = element.attributes;
  const base: ColorBase | undefined = rgb && /^(?:[\da-f]{2})?[\da-f]{6}$/i.test(rgb) ? { rgb: rgb.slice(-6).toUpperCase() }
    : theme !== undefined && THEME_COLORS[Number(theme)] ? { theme: THEME_COLORS[Number(theme)]! }
      : indexed !== undefined && Number.isInteger(Number(indexed)) ? { indexed: Number(indexed) }
        : auto !== undefined && isYes(auto) ? { auto: true } : undefined;
  const change = Number(tint);
  return base && (change ? { ...base, changes: [['tintShade', change]] } : base);
}

export function writeColor(color: Color | undefined, name = 'x:color'): XmlElement | undefined {
  if (!color) return undefined;
  const tint = color.changes?.find(([change]) => change === 'tintShade')?.[1];
  if ('theme' in color) {
    const slot =
      ({ tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' } as Partial<Record<ThemeColorName, ThemeColorName>>)[color.theme] ??
      color.theme;
    return xml(name, { theme: Math.max(0, THEME_COLORS.indexOf(slot)), tint });
  }
  if ('rgb' in color) return xml(name, { rgb: `FF${color.rgb}`, tint });
  return 'indexed' in color ? xml(name, { indexed: color.indexed, tint }) : xml(name, { auto: true });
}

