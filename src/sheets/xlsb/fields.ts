// What is in a record, one after the other, and what each of that is in SpreadsheetML: a list of `Field`s goes both ways.
//
//   [u32('sheetId'), rel(), text('name')]      <x:sheet sheetId="1" r:id="rId1" name="Data"/>
//
// Most of a workbook is read and written by such lists (shapes/), and the code for xlsx makes of the elements what the
// model has.
import { BLACK, type Rgba } from '../../core/color.ts';
import { fromBase64, toBase64 } from '../../core/base64.ts';
import { attribute, child, elements, isElement, textContent, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import type { Reader, Writer } from '../../core/ole/biff/bytes.ts';
import type { TokenClass } from '../biff/functions.ts';
import type { Cell } from '../biff/formula/read.ts';
import type { Tokens } from '../biff/formula/write.ts';
import { readTint } from '../biff/look.ts';
import { cellName, parseCell, parseRange, parseRanges, rangeName } from '../refs.ts';
import type { CellRange } from '../grid.ts';
import { escape, isYes, unescape } from '../xlsx/fields.ts';

// An element that is made into records, with the one it is in.
export interface Source {
  readonly element: XmlElement;
  readonly parent?: Source | undefined;
}
// One that is being made from records.
export interface Frame extends Source {
  readonly element: Building;
  readonly marks: Set<string>;             // fields that will follow, by what an earlier one said
}
export interface Building {
  readonly name: string;
  readonly attributes: Record<string, string>;
  readonly children: XmlNode[];
}

// What fields need of the workbook around them.
export interface Book {
  // Places in a formula are from the corner of the ranges it is for.
  readFormula(tokens: Reader, extra: Reader, ranges?: string): string;
  writeFormula(text: string, ranges?: string, as?: TokenClass): Tokens;
  // Conditions of Excel 2010 have their looks in a list of their own.
  look(index: number): XmlElement | undefined;
  lookIndex(look: XmlElement): number;
  // Runs of text have their fonts among those of the cells.
  font(index: number): XmlElement | undefined;
  fontIndex(font: XmlElement): number;
  rgb(color: ColorAttributes): Rgba;       // which one it is with this theme and palette
  readonly sheet: number;                  // the number of the sheet that is written
  readonly date1904: boolean;
}

export interface Field {
  read(reader: Reader, to: Frame, book: Book): void;
  write(out: Writer, from: Source, book: Book): void;
}

// ---- attributes ----

// 'x:pageSetUpPr/fitToPage' is an attribute of a child.
export function setAttribute({ element }: Frame, path: string, value: string): void {
  const slash = path.lastIndexOf('/');
  if (slash < 0) element.attributes[path] = value;
  else childOf(element, path.slice(0, slash)).attributes[path.slice(slash + 1)] = value;
}
export function getAttribute({ element }: Source, path: string): string | undefined {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? element.attributes[path] : attribute(child(element, path.slice(0, slash)), path.slice(slash + 1));
}

export function childOf(parent: Building, name: string): Building {
  const found = parent.children.find((node) => isElement(node) && node.name === name);
  return found ? (found as Building) : add(parent, name);
}
export function add(parent: Building, name: string, attributes: Record<string, string> = {}, text?: string): Building {
  const element: Building = { name, attributes, children: text === undefined ? [] : [text] };
  parent.children.push(element);
  return element;
}

// ---- numbers ----

type Size = 'u8' | 'u16' | 'u32' | 'i32' | 'f64';
interface NumberOptions {
  readonly usual?: number;                 // what no attribute means
  readonly none?: number;                  // stands for nothing
  readonly plus?: number;                  // the attribute is so much more
  readonly per?: number;                   // the attribute is in units of which there are so many here
}

const put = (out: Writer, size: Size, value: number): Writer =>
  (size === 'u8' ? out.u8(value) : size === 'u16' ? out.u16(value) : size === 'f64' ? out.f64(value) : out.u32(value >>> 0));

const number = (size: Size) => (name: string, { usual, none, plus = 0, per = 1 }: NumberOptions = {}): Field => ({
  read(reader, to) {
    const value = reader[size]();
    if (value !== usual && value !== none) setAttribute(to, name, String((value + plus) / per));
  },
  write(out, from) {
    const given = Number(getAttribute(from, name) ?? NaN);
    put(out, size, Number.isFinite(given) ? (size === 'f64' ? given : Math.round(given * per - plus)) : usual ?? none ?? 0);
  },
});
export const u8 = number('u8'), u16 = number('u16'), u32 = number('u32'), i32 = number('i32'), f64 = number('f64');
export const NONE = 0xffffffff;            // for `none`

// The hash of a password.
export const hex16 = (name: string): Field => ({
  read(reader, to) {
    const value = reader.u16();
    if (value) setAttribute(to, name, value.toString(16).toUpperCase().padStart(4, '0'));
  },
  write: (out, from) => { out.u16(parseInt(getAttribute(from, name) ?? '0', 16) || 0); },
});

// Yes or no in so many bytes.
export const yes = (size: Size, name: string, usual = false, isInverted = false): Field => ({
  read(reader, to) {
    const value = (reader[size]() !== 0) !== isInverted;
    if (value !== usual) setAttribute(to, name, value ? '1' : '0');
  },
  write(out, from) {
    const text = getAttribute(from, name);
    put(out, size, (text === undefined ? usual : isYes(text)) !== isInverted ? 1 : 0);
  },
});

type Words = readonly (string | undefined)[];

// One of a list of words, by its place there. Without the attribute it is `usual`.
export const word = (size: Size, name: string, words: Words, usual?: string): Field => ({
  read(reader, to) {
    const found = words[reader[size]()];
    if (found !== undefined && found !== usual) setAttribute(to, name, found);
  },
  write: (out, from) => { put(out, size, Math.max(0, words.indexOf(getAttribute(from, name) ?? usual))); },
});

export const skip = (count: number, value = 0): Field => ({
  read(reader) { reader.skip(Math.min(count, reader.left)); },
  write(out) { for (let i = 0; i < count; i++) out.u8(value); },
});

// How many children there are of a name.
export const count = (name: string, size: Size = 'u32'): Field => ({
  read(reader) { reader[size](); },
  write: (out, { element }) => { put(out, size, [...elements(element, name)].length); },
});

// ---- bits ----

// Bits from the lowest on: so many that mean nothing, or
//   'name'    1 is yes, and no attribute is no
//   '+name'   1 is yes, and no attribute is that too
//   '-name'   1 is no, and no attribute is yes
//   '?name'   whether a field of that name follows
//   '!'       always 1
//   [bits, 'name', words, usual]     one of a list of words
type Bit = number | string | readonly [bits: number, name: string, words: Words, usual?: string] | BitField;
export interface BitField {
  readonly bits: number;
  read(value: number, to: Frame): void;
  write(from: Source): number;
}

// Bits that are a number.
export const bits = (bits: number, name: string, usual?: number): BitField => ({
  bits,
  read(value, to) { if (value !== usual) setAttribute(to, name, String(value)); },
  write: (from) => Number(getAttribute(from, name) ?? usual ?? 0) || 0,
});

const MARKS = /^[+\-?!]/;
function bitField(bit: Bit): BitField {
  if (typeof bit === 'number') return { bits: bit, read() {}, write: () => 0 };
  if (typeof bit === 'string') {
    const kind = MARKS.exec(bit)?.[0], name = kind ? bit.slice(1) : bit, usual = kind === '+' || kind === '-';
    const flips = kind === '-' ? 1 : 0;
    if (kind === '!') return { bits: 1, read() {}, write: () => 1 };
    if (kind === '?') {
      return {
        bits: 1, read: (value, { marks }) => { if (value) marks.add(name); }, write: (from) => (hasField(from, name) ? 1 : 0),
      };
    }
    return {
      bits: 1,
      read(value, to) { if ((value !== flips) !== usual) setAttribute(to, name, usual ? '0' : '1'); },
      write(from) {
        const text = getAttribute(from, name);
        return (text === undefined ? usual : isYes(text)) ? 1 - flips : flips;
      },
    };
  }
  if ('bits' in bit) return bit;
  const [bits, name, words, usual = words[0]] = bit;
  return {
    bits,
    read(value, to) {
      const found = words[value];
      if (found !== undefined && found !== usual) setAttribute(to, name, found);
    },
    write: (from) => Math.max(0, words.indexOf(getAttribute(from, name) ?? usual)),
  };
}
const hasField = (frame: Source, name: string): boolean =>
  getAttribute(frame, name) !== undefined || child(frame.element, name) !== undefined;

export function flags(size: 1 | 2 | 3 | 4, ...bits: readonly Bit[]): Field {
  const all = bits.map(bitField);
  return {
    read(reader, to) {
      let value = 0, at = 0;
      for (let i = 0; i < size; i++) value += reader.u8() * 2 ** (i * 8);
      for (const one of all) {
        one.read(Math.floor(value / 2 ** at) % 2 ** one.bits, to);
        at += one.bits;
      }
    },
    write(out, from) {
      let value = 0, at = 0;
      for (const one of all) {
        value += (one.write(from) % 2 ** one.bits) * 2 ** at;
        at += one.bits;
      }
      for (let i = 0; i < size; i++) out.u8(Math.floor(value / 2 ** (i * 8)) & 0xff);
    },
  };
}

// Fields that are there only if an earlier one ('?name' in flags) said so.
export const ifAny = (name: string, ...fields: readonly Field[]): Field => ({
  read(reader, to, book) { if (to.marks.has(name)) for (const field of fields) field.read(reader, to, book); },
  write(out, from, book) { if (hasField(from, name)) for (const field of fields) field.write(out, from, book); },
});

// ---- text ----

const MISSING = 0xffffffff;
export function readText(reader: Reader): string {
  const length = reader.u32();
  return length === MISSING ? '' : reader.utf16(length);
}
export function readNullable(reader: Reader): string | undefined {
  const length = reader.u32();
  return length === MISSING ? undefined : reader.utf16(length);
}
export const writeText = (out: Writer, value: string): Writer => out.u32(value.length).utf16(value);
export const writeNullable = (out: Writer, value: string | undefined): Writer =>
  (value === undefined ? out.u32(MISSING) : writeText(out, value));

export const text = (name: string): Field => ({
  read(reader, to) {
    const value = readText(reader);
    if (value) setAttribute(to, name, escape(value));
  },
  write: (out, from) => { writeText(out, unescape(getAttribute(from, name) ?? '')); },
});
// One that can be missing, which is not the same as empty.
export const nullable = (name: string): Field => ({
  read(reader, to) {
    const value = readNullable(reader);
    if (value !== undefined) setAttribute(to, name, escape(value));
  },
  write(out, from) {
    const value = getAttribute(from, name);
    writeNullable(out, value === undefined ? undefined : unescape(value));
  },
});
export const rel = (name = 'r:id'): Field => nullable(name);

// The text in the element, or in a child of it.
export const content: Field = {
  read(reader, { element }) { element.children.push(escape(readText(reader))); },
  write: (out, { element }) => { writeText(out, unescape(textContent(element))); },
};
export const childText = (name: string): Field => ({
  read(reader, { element }) {
    const value = readNullable(reader);
    if (value) add(element, name, {}, escape(value));
  },
  write(out, { element }) {
    const found = child(element, name);
    writeNullable(out, found && unescape(textContent(found)));
  },
});

// ---- places ----

export const readRange = (reader: Reader): CellRange => {
  const top = reader.u32(), bottom = reader.u32(), left = reader.u32(), right = reader.u32();
  return { top, bottom: Math.max(top, bottom), left, right: Math.max(left, right) };
};
export const writeRange = (out: Writer, { top, bottom, left, right }: CellRange): Writer =>
  out.u32(top).u32(bottom).u32(left).u32(right);
const CORNER: CellRange = { top: 0, bottom: 0, left: 0, right: 0 };

export const range = (name = 'ref'): Field => ({
  read: (reader, to) => setAttribute(to, name, rangeName(readRange(reader))),
  write: (out, from) => { writeRange(out, parseRange(getAttribute(from, name) ?? '') ?? CORNER); },
});
export const cell = (name: string, usual?: string): Field => ({
  read(reader, to) {
    const place = cellName(reader.u32(), reader.u32());
    if (place !== usual) setAttribute(to, name, place);
  },
  write(out, from) {
    const place = parseCell(getAttribute(from, name) ?? usual ?? 'A1');
    out.u32(place?.row ?? 0).u32(place?.column ?? 0);
  },
});

export function readRanges(reader: Reader): string {
  const list: string[] = [];
  for (let left = reader.i32(); left > 0; left--) list.push(rangeName(readRange(reader)));
  return list.join(' ');
}
export function writeRanges(out: Writer, value: string): void {
  const list = value.split(/\s+/).flatMap((one) => { const found = parseRange(one); return found ? [found] : []; });
  out.u32(list.length);
  for (const one of list) writeRange(out, one);
}
export const ranges = (name = 'sqref'): Field => ({
  read: (reader, to) => setAttribute(to, name, readRanges(reader)),
  write: (out, from) => writeRanges(out, getAttribute(from, name) ?? ''),
});

// ---- formulas ----

export const rangesOf = (frame: Source | undefined): string | undefined => {
  for (let at = frame; at; at = at.parent) {
    const { element } = at, found = element.attributes['sqref'] ?? textContent(child(element, 'xm:sqref'));
    if (found) return found;
  }
  return undefined;
};

// What is relative in the formula of a condition counts from the first cell of its ranges.
export function corner(ranges: string): Cell {
  const all = parseRanges(ranges);
  return all.length ? { row: Math.min(...all.map(({ top }) => top)), column: Math.min(...all.map(({ left }) => left)) }
    : { row: 0, column: 0 };
}

// Whether a formula gives places, as that of a list of choices and that of a small chart do.
const wanted = ({ element }: Source): TokenClass =>
  (element.attributes['type'] === 'list' || element.name.startsWith('x14:sparkline') ? 'R' : 'V');

// Tokens with their length in front, and what belongs to them behind, likewise.
export function readParsed(reader: Reader, book: Book, places?: string): string {
  const tokens = reader.sub(reader.u32()), more = reader.left >= 4 ? reader.u32() : 0;
  const extra = reader.sub(Math.min(more, reader.left));
  return tokens.left ? book.readFormula(tokens, extra, places) : '';
}
export function writeParsed(out: Writer, value: string, book: Book, places?: string, as?: TokenClass): void {
  const { tokens, extra } = value ? book.writeFormula(value, places, as) : NO_TOKENS;
  out.u32(tokens.length).bytes(tokens).u32(extra.length).bytes(extra);
}
export const NO_TOKENS: Tokens = { tokens: new Uint8Array(0), extra: new Uint8Array(0) };

export const formulaOf = (element: XmlElement | undefined, ...path: string[]): string => {
  const found = path.length ? child(element, ...path) : element;
  return found ? unescape(textContent(found)) : '';
};

// As a child with the text. One that is empty has no tokens.
export const formula = (name: string): Field => ({
  read(reader, to, book) {
    const value = readParsed(reader, book, rangesOf(to));
    if (value) add(to.element, name, {}, escape(value));
  },
  write: (out, from, book) => writeParsed(out, formulaOf(from.element, name), book, rangesOf(from), wanted(from)),
});

// What records that came with Excel 2010 begin with: ranges, formulas and a relationship, as far as they have any.
interface Header { readonly ranges?: string; readonly formulas?: readonly string[]; readonly rel?: string }
const HAS_REFS = 1, HAS_RANGES = 2, HAS_FORMULAS = 4, HAS_REL = 8, ADJUSTS = 2;

export const header = ({ ranges: rangesName, formulas = [], rel: relName }: Header = {}): Field => ({
  read(reader, to, book) {
    const kinds = reader.u32(), path = (name: string, value: string): void => {
      const names = name.split('/');
      let parent = to.element;
      for (const part of names.slice(0, -1)) parent = childOf(parent, part);
      add(parent, names.at(-1)!, {}, escape(value));
    };
    if (kinds & HAS_REFS) for (let left = reader.u32(); left > 0; left--) reader.skip(20);
    if (kinds & HAS_RANGES) for (let left = reader.u32(); left > 0; left--) {
      const value = readRanges(reader.skip(4));
      if (rangesName) path(rangesName, value);
    }
    if (kinds & HAS_FORMULAS) for (let i = 0, all = reader.u32(); i < all; i++) {
      const size = reader.skip(4).u32(), more = reader.u32(), tokens = reader.sub(size), extra = reader.sub(more);
      const name = formulas[i] ?? formulas.at(-1);
      const value = name && size ? book.readFormula(tokens, extra, rangesOf(to)) : '';
      if (name && value) path(name, value);
    }
    if (kinds & HAS_REL) {
      const value = reader.utf16(reader.u16());
      if (relName) setAttribute(to, relName, value);
    }
  },
  write(out, from, book) {
    const { element } = from, places = rangesName ? formulaOf(element, rangesName) : '', texts: string[] = [];
    const relation = relName && getAttribute(from, relName);
    for (const name of new Set(formulas)) {
      const names = name.split('/'), parent = names.length > 1 ? child(element, ...names.slice(0, -1)) : element;
      for (const found of elements(parent, names.at(-1))) texts.push(formulaOf(found));
    }
    out.u32((places ? HAS_RANGES : 0) | (texts.length ? HAS_FORMULAS : 0) | (relation ? HAS_REL : 0));
    if (places) writeRanges(out.u32(1).u32(ADJUSTS), places);
    if (texts.length) out.u32(texts.length);
    for (const value of texts) {
      const { tokens, extra } = book.writeFormula(value, rangesOf(from), wanted(from));
      out.u32(ADJUSTS).u32(tokens.length).u32(extra.length).bytes(tokens).bytes(extra);
    }
    if (relation) out.u16(relation.length).utf16(relation);
  },
});

// ---- colors ----

const KINDS = ['auto', 'indexed', 'rgb', 'theme'] as const;
type ColorAttributes = Readonly<Record<string, string>>;

export function readColor(reader: Reader): ColorAttributes | undefined {
  const kind = KINDS[reader.u8() >> 1], index = reader.u8(), tint = readTint(reader.i16()), rgba = reader.bytes(4);
  if (kind === undefined) return undefined;
  const [red = 0, green = 0, blue = 0, alpha = 0] = rgba;
  const value = kind === 'auto' ? '1' : kind === 'rgb'
    ? [alpha, red, green, blue].map((part) => part.toString(16).padStart(2, '0')).join('').toUpperCase() : String(index);
  return { [kind]: value, ...(tint && { tint: String(tint) }) };
}

// What it is by its number, and also what that is in red, green and blue, for programs that go by that.
export function writeColor(out: Writer, attributes: ColorAttributes | undefined, book: Book): Writer {
  const kind = attributes ? Math.max(0, KINDS.findLastIndex((one) => attributes[one] !== undefined)) : 0;
  const value = attributes?.[KINDS[kind]!] ?? '';
  const [red, green, blue] = attributes ? book.rgb(kind === 2 ? { rgb: value } : attributes) : BLACK;
  const alpha = kind === 2 && value.length === 8 ? parseInt(value.slice(0, 2), 16) || 0 : 255;
  const tint = Math.round(Number(attributes?.['tint'] ?? 0) * 32767) || 0;
  out.u8((kind << 1) | 1).u8(kind === 2 ? 0xff : kind === 0 ? 0 : Number(value) & 0xff).u16(tint & 0xffff);
  return out.u8(red).u8(green).u8(blue).u8(alpha);
}

// A color without any more to it: red, green, blue, and a byte that means nothing.
export function readRgb(reader: Reader): string {
  const [red = 0, green = 0, blue = 0] = reader.bytes(4);
  return [0, red, green, blue].map((part) => part.toString(16).padStart(2, '0')).join('').toUpperCase();
}
export function writeRgb(out: Writer, value = '0'): Writer {
  const number = parseInt(value, 16) || 0;
  return out.u8((number >>> 16) & 255).u8((number >>> 8) & 255).u8(number & 255).u8(0);
}

// A child that is a color. One that is automatic is as good as none.
export const color = (name: string): Field => ({
  read(reader, { element }) {
    const found = readColor(reader);
    if (found && !found['auto']) add(element, name, found);
  },
  write: (out, { element }, book) => { writeColor(out, child(element, name)?.attributes, book); },
});
// The element is one itself.
export const ownColor: Field = {
  read(reader, { element }) { Object.assign(element.attributes, readColor(reader)); },
  write: (out, { element }, book) => { writeColor(out, element.attributes, book); },
};

// ---- others ----

const GUID = [[3, 2, 1, 0], [5, 4], [7, 6], [8, 9], [10, 11, 12, 13, 14, 15]] as const; // which byte is where in the text
export function readGuid(reader: Reader): string | undefined {
  const bytes = reader.bytes(16);
  const part = (places: readonly number[]): string => places.map((at) => bytes[at]!.toString(16).padStart(2, '0')).join('');
  return bytes.some((byte) => byte) ? `{${GUID.map(part).join('-').toUpperCase()}}` : undefined;
}
export function writeGuid(out: Writer, value = ''): Writer {
  const digits = value.replace(/[^0-9a-f]/gi, '').padEnd(32, '0'), bytes = new Uint8Array(16);
  GUID.flat().forEach((at, i) => { bytes[at] = parseInt(digits.slice(i * 2, i * 2 + 2), 16); });
  return out.bytes(bytes);
}
export const guid = (name: string): Field => ({
  read(reader, to) {
    const value = readGuid(reader);
    if (value) setAttribute(to, name, value);
  },
  write: (out, from) => { writeGuid(out, getAttribute(from, name)); },
});

// Bytes with their number in front, which are text in base 64.
export const base64 = (name: string): Field => ({
  read(reader, to) {
    const bytes = reader.bytes(reader.u32());
    if (bytes.length) setAttribute(to, name, toBase64(bytes));
  },
  write(out, from) {
    const bytes = fromBase64(getAttribute(from, name) ?? '');
    out.u32(bytes.length).bytes(bytes);
  },
});

// The hash of a password that is a good one, with what went into it.
export function iso(hash = 'hashValue', salt = 'saltValue', algorithm = 'algorithmName'): Field {
  const parts = [base64(hash), base64(salt), nullable(algorithm)];
  return {
    read: (reader, to, book) => { for (const part of parts) part.read(reader, to, book); },
    write: (out, from, book) => { for (const part of parts) part.write(out, from, book); },
  };
}

export const custom = (read: Field['read'], write: Field['write']): Field => ({ read, write });
