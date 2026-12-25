// What is in a record, one after the other, and what each of that is in SpreadsheetML: a list of `Field`s goes both ways.
//
//   [u16('fld'), flags(1, 'sd', '+compact')]      <x:pivotField fld="1" sd="1" compact="0"/>
//
// These serve xls and xlsb; what only the one or the other has is with them.
import { entryOf, setEntry } from '../../core/entries.ts';
import { attribute, child, elements, isElement, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import type { Reader, Writer } from '../../core/ole/biff/bytes.ts';
import { isYes } from '../xlsx/fields.ts';

// An element that is made into records, with the one it is in.
export interface Source {
  readonly element: XmlElement;
  readonly parent?: Source | undefined;
}
// One that is being made from records.
export interface Frame extends Source {
  readonly element: Building;
  readonly marks: Map<string, number>;     // fields that will follow, by what an earlier one said, and how long they are
}
export interface Building {
  readonly name: string;
  readonly attributes: Record<string, string>;
  readonly children: XmlNode[];
}

// `B` is what fields need of the workbook around them.
export interface FieldOf<B> {
  read(reader: Reader, to: Frame, book: B): void;
  write(out: Writer, from: Source, book: B): void;
}

type Field = FieldOf<unknown>;

export const custom = <B>(read: FieldOf<B>['read'], write: FieldOf<B>['write']): FieldOf<B> => ({ read, write });

// ---- attributes ----

// 'x:pageSetUpPr/fitToPage' is an attribute of a child.
export function setAttribute({ element }: Frame, path: string, value: string): void {
  const slash = path.lastIndexOf('/');
  if (slash < 0) setEntry(element.attributes, path, value);
  else setEntry(childOf(element, path.slice(0, slash)).attributes, path.slice(slash + 1), value);
}
export function getAttribute({ element }: Source, path: string): string | undefined {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? entryOf(element.attributes, path) : attribute(child(element, path.slice(0, slash)), path.slice(slash + 1));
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

type Size = 'u8' | 'u16' | 'i16' | 'u32' | 'i32' | 'f64';
interface NumberOptions {
  readonly usual?: number;                 // what no attribute means
  readonly none?: number;                  // stands for nothing
  readonly plus?: number;                  // the attribute is so much more
  readonly per?: number;                   // the attribute is in units of which there are so many here
}

const put = (out: Writer, size: Size, value: number): Writer =>
  (size === 'u8' ? out.u8(value) : size === 'u16' || size === 'i16' ? out.u16(value & 0xffff)
    : size === 'f64' ? out.f64(value) : out.u32(value >>> 0));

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
export const u8 = number('u8'), u16 = number('u16'), i16 = number('i16'), u32 = number('u32'), i32 = number('i32'), f64 = number('f64');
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
        bits: 1, read: (value, { marks }) => { if (value) marks.set(name, 1); }, write: (from) => (hasField(from, name) ? 1 : 0),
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
export const hasField = (frame: Source, name: string): boolean =>
  getAttribute(frame, name) !== undefined || child(frame.element, name) !== undefined;

export function flags(size: 1 | 2 | 3 | 4, ...bits: readonly Bit[]): Field {
  const all = bits.map(bitField);
  return {
    read(reader, to) {
      let value = 0, at = 0;
      // Betas of Excel 2007 have fewer: those that came later are off
      for (let i = 0; i < size && (!i || reader.left); i++) value += reader.u8() * 2 ** (i * 8);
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
export const ifAny = <B>(name: string, ...fields: readonly FieldOf<B>[]): FieldOf<B> => ({
  read(reader, to, book) { if (to.marks.has(name)) for (const field of fields) field.read(reader, to, book); },
  write(out, from, book) { if (hasField(from, name)) for (const field of fields) field.write(out, from, book); },
});
