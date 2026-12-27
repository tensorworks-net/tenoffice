// The fonts of a document: w:fonts (§17.8), and those that are in the file. The latter are scrambled, with a key that is
// written beside them, to keep people from taking them out: the first 32 bytes are combined with it (§17.8.1).
import type { Media } from '../../core/document/document.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { child, xml, type XmlElement } from '../../core/package/xml.ts';
import type { FontInfo } from '../model.ts';
import { ignored, property, readProps, value, words, writeChildren, type Codec, type Codecs } from './codec.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { limitedName } from './values.ts';

type Embedded = NonNullable<FontInfo['embedded']>;
const SLOTS = { regular: 'w:embedRegular', bold: 'w:embedBold', italic: 'w:embedItalic', boldItalic: 'w:embedBoldItalic' } as const;
const FAMILIES = words<NonNullable<FontInfo['family']>>({ roman: 'roman', swiss: 'swiss', modern: 'modern', script: 'script', decorative: 'decorative', auto: 'auto' });
const PITCHES = words<NonNullable<FontInfo['pitch']>>({ fixed: 'fixed', variable: 'variable', default: 'default' });

const hex = (value: number): string => value.toString(16).toUpperCase().padStart(2, '0');
const FONT: Codecs<FontInfo> = {
  'w:altName': value('alternative', String, String),
  'w:panose1': value('panose', String, String),
  'w:charset': property('charset', ({ attributes: { 'w:val': code } }) => (code && /^\d{3}$/.test(code) ? hex(Number(code)) : code?.padStart(2, '0')), (charset, name) => (/^[\da-f]{1,2}$/i.test(charset) ? xml(name, { 'w:val': charset.padStart(2, '0') }) : undefined)), // some write decimals, and RTF has larger ones
  'w:family': value('family', FAMILIES.read, FAMILIES.write),
  'w:notTrueType': null,
  'w:pitch': value('pitch', PITCHES.read, PITCHES.write),
  'w:sig': null,
  ...Object.fromEntries(Object.values(SLOTS).map((name) => [name, ignored as Codec<FontInfo>])),
};

export function readFonts(root: XmlElement | undefined, context: ReadContext): Record<string, FontInfo> | undefined {
  const fonts: Record<string, FontInfo> = {};
  for (const element of root?.children ?? []) {
    if (typeof element !== 'object' || !('name' in element) || element.name !== 'w:font') continue;
    const embedded: Record<string, string> = {};
    for (const [slot, name] of Object.entries(SLOTS)) {
      const found = child(element, name)?.attributes, id = found && readFont(found['r:id'], found['w:fontKey'], context);
      if (id !== undefined) setEntry(embedded, slot, id);
    }
    setEntry(fonts, element.attributes['w:name'] ?? '', { ...readProps(element, FONT, context), ...(Object.keys(embedded).length && { embedded: embedded as Embedded }) });
  }
  return Object.keys(fonts).length ? fonts : undefined;
}

function readFont(relationship: string | undefined, key: string | undefined, { package: file, source, media }: ReadContext): string | undefined {
  const part = file.relationship(source, relationship)?.target, id = part && media.add(part);
  if (!id) return undefined;
  const { data, name } = entryOf(media.media, id)!, font = key ? scramble(data, key) : data, plain = isFont(font) ? font : data;
  if (plain !== data && /^\{[\dA-F-]{36}\}$/.test(key!)) scrambled.set(plain, { key: key!, data });
  setEntry(media.media, id, { type: startsWith(plain, 'OTTO') ? 'font/otf' : 'font/ttf', data: plain, ...(name && { name }) });
  return id;
}

const startsWith = (data: Uint8Array, text: string): boolean => [...text].every((char, i) => data[i] === char.charCodeAt(0));
const isFont = (data: Uint8Array): boolean => ['\0\x01\0\0', 'OTTO', 'true', 'ttcf'].some((start) => startsWith(data, start));

function scramble(data: Uint8Array, key: string): Uint8Array {
  const bytes = (key.match(/[0-9a-f]{2}/gi) ?? []).map((digits) => Number.parseInt(digits, 16)).reverse();
  if (bytes.length !== 16) return data;
  const result = data.slice();
  for (let i = 0; i < 32 && i < result.length; i++) result[i]! ^= bytes[i % 16]!;
  return result;
}

export function writeFonts(fonts: Readonly<Record<string, FontInfo>>, media: Readonly<Record<string, Media>>, context: WriteContext): XmlElement {
  const written = new Map<string, readonly [relationship: string, key: string]>();
  const embed = (id: string): readonly [string, string] | undefined => {
    const medium = entryOf(media, id);
    if (!medium) return undefined;
    let known = written.get(id);
    if (!known) {
      const part = `/word/fonts/font${written.size + 1}.odttf`, { key, data } = scrambledAs(medium.data);
      context.package.set(part, 'application/vnd.openxmlformats-officedocument.obfuscatedFont', data);
      written.set(id, (known = [context.package.relate(context.source, 'font', part), key]));
    }
    return known;
  };
  return xml('w:fonts', null, Object.entries(fonts).map(([name, font]) => xml('w:font', { 'w:name': limitedName(name, 31) }, writeChildren(font, FONT, context, Object.entries(SLOTS).map(([slot, element]) => {
    const id = font.embedded?.[slot as keyof Embedded], found = id === undefined ? undefined : embed(id);
    return found && xml(element, { 'r:id': found[0], 'w:fontKey': found[1] });
  })))));
}

// What a font is in the file. It is kept, for as long as it is the same it need not be compressed again.
const scrambled = new WeakMap<Uint8Array, { readonly key: string; readonly data: Uint8Array }>();
function scrambledAs(font: Uint8Array): { readonly key: string; readonly data: Uint8Array } {
  let result = scrambled.get(font);
  if (!result) {
    const key = keyOf(font);
    scrambled.set(font, (result = { key, data: scramble(font, key) }));
  }
  return result;
}

// A key that depends on the font alone, so that the same document gives the same file.
function keyOf(data: Uint8Array): string {
  const words = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b];
  for (let i = 0; i < data.length; i += 1 + (data.length >> 14)) words[i & 3] = Math.imul(words[i & 3]! ^ data[i]!, 0x01000193) + i;
  const hex = words.map((word) => (word >>> 0).toString(16).padStart(8, '0')).join('').toUpperCase();
  return `{${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}}`;
}
