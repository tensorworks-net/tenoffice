// The objects a PDF file is made of, and how they are written (ISO 32000-1, chapter 7). Objects that are not streams
// are packed together in compressed ones, and the table of where everything is is one too, as since PDF 1.5.
import { concat } from '../../package/bytes.ts';
import { crc32 } from '../../package/checksum.ts';
import { zlib } from '../../package/deflate.ts';
import type { Cipher } from './encrypt.ts';

// Numbers, booleans, arrays and objects (dictionaries) stand for themselves, strings for text.
export type PdfValue = number | boolean | string | Ref | Name | Raw | readonly PdfValue[] | PdfDictionary;
export type PdfDictionary = { readonly [key: string]: PdfValue | undefined };

export class Ref {
  readonly id: number;
  constructor(id: number) { this.id = id; }
}
export class Name {
  readonly name: string;
  constructor(name: string) { this.name = name; }
}
// Something already written as PDF has it.
export class Raw {
  readonly text: string;
  constructor(text: string) { this.text = text; }
}

export const name = (text: string): Name => new Name(text);
export const raw = (text: string): Raw => new Raw(text);

const LARGEST = 1e9;                       // larger whole numbers are errors to some readers

// To a precision no reader needs more of; exponents are not allowed.
export function number(value: number): string {
  if (!(Math.abs(value) <= LARGEST)) return value > 0 ? String(LARGEST) : value < 0 ? String(-LARGEST) : '0';
  if (Number.isInteger(value)) return String(value);
  const text = value.toFixed(Math.abs(value) < 1 ? 6 : 4).replace(/(?:\.|(?<![.0]))0+$/, '');
  return text === '-0' ? '0' : text;
}
export const numbers = (...values: readonly number[]): string => values.map(number).join(' ');

const nameText = (text: string): string => `/${text.replace(/[^!-~]|[#()<>[\]{}/%]/g, (character) => [...encoder.encode(character)].map((byte) => `#${byte.toString(16).padStart(2, '0')}`).join(''))}`;

// ASCII as it is, anything else as UTF-16 with a byte order mark.
export function textString(text: string): string {
  if (/^[\n\r\t -~]*$/.test(text)) return `(${text.replace(/[\\()]/g, '\\$&').replace(/\r/g, '\\r')})`;
  return `<FEFF${utf16(text)}>`;
}
export const utf16 = (text: string): string => Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')).join('');

export function write(value: PdfValue): string {
  if (typeof value === 'number') return number(value);
  if (typeof value === 'string') return textString(value);
  if (typeof value === 'boolean') return String(value);
  if (value instanceof Ref) return `${value.id} 0 R`;
  if (value instanceof Name) return nameText(value.name);
  if (value instanceof Raw) return value.text;
  if (isArray(value)) return `[${value.map(write).join(' ')}]`;
  return `<<${Object.entries(value).map(([key, value]) => (value === undefined ? '' : `${nameText(key)} ${write(value)}`)).join('')}>>`;
}
const isArray = (value: PdfValue): value is readonly PdfValue[] => Array.isArray(value);

const encoder = new TextEncoder();
export const bytes = (text: string): Uint8Array<ArrayBuffer> => encoder.encode(text);

const PACKED = 100;                        // objects in one compressed stream

export class PdfFile {
  readonly #parts: Uint8Array[] = [];
  #length = 0;
  #table?: number;                         // the object that says where the others are, and is not encrypted
  #count = 0;                              // of objects
  readonly #places: { readonly stream?: number; readonly at: number }[] = []; // by number: in which stream and which one there, or where in the file
  readonly #waiting: { readonly id: number; readonly text: string }[] = [];
  readonly #cipher?: Cipher;

  constructor(cipher?: Cipher) {
    this.#cipher = cipher;
    this.#append(Uint8Array.of(...bytes('%PDF-1.7\n%'), 0xe2, 0xe3, 0xcf, 0xd3, 10)); // the last are to tell that it is not text
  }

  #append(data: Uint8Array): void {
    this.#parts.push(data);
    this.#length += data.length;
  }

  // For what others refer to before it is written.
  reserve(): Ref {
    return new Ref(++this.#count);
  }

  add(value: PdfValue, ref = this.reserve()): Ref {
    this.#waiting.push({ id: ref.id, text: write(value) });
    if (this.#waiting.length >= PACKED) this.#pack();
    return ref;
  }

  // Compressed, unless the dictionary says that the data is already in a form of its own. The dictionary may have no text in it:
  // that would have to be encrypted by itself, as that of other objects is with the stream they are in.
  stream(dictionary: PdfDictionary, data: Uint8Array | string, ref = this.reserve()): Ref {
    const plain = typeof data === 'string' ? bytes(data) : data;
    const packed = dictionary.Filter ? plain : zlib(plain);
    const isSmaller = !dictionary.Filter && packed.length < plain.length;
    this.#places[ref.id] = { at: this.#length };
    const written = isSmaller ? packed : plain, body = this.#cipher && ref.id !== this.#table ? this.#cipher.encrypt(written) : written;
    this.#append(bytes(`${ref.id} 0 obj\n${write({ ...dictionary, ...isSmaller && { Filter: name('FlateDecode') }, Length: body.length })}\nstream\n`));
    this.#append(body);
    this.#append(bytes('\nendstream\nendobj\n'));
    return ref;
  }

  // For what may not be packed: what says how to open all others.
  #plain(value: PdfValue): Ref {
    const ref = this.reserve();
    this.#places[ref.id] = { at: this.#length };
    this.#append(bytes(`${ref.id} 0 obj\n${write(value)}\nendobj\n`));
    return ref;
  }

  #pack(): void {
    const objects = this.#waiting.splice(0);
    if (!objects.length) return;
    const ref = this.reserve();
    let index = '', body = '';
    for (const [i, { id, text }] of objects.entries()) {
      this.#places[id] = { stream: ref.id, at: i };
      index += `${id} ${body.length} `;    // the text is all ASCII
      body += `${text}\n`;
    }
    this.stream({ Type: name('ObjStm'), N: objects.length, First: index.length }, index + body, ref);
  }

  // Twice the same, for the file has not been changed since it was made. Files with the same content have the same.
  #identity(): PdfValue {
    let crc = 0;
    const parts = Array.from({ length: 4 }, () => {
      for (const part of this.#parts) crc = crc32(part, crc);
      return crc.toString(16).padStart(8, '0');
    });
    return raw(`[<${parts.join('')}> <${parts.join('')}>]`);
  }

  // Everything is in; `trailer` names the catalog and the information.
  finish(trailer: PdfDictionary): Uint8Array<ArrayBuffer> {
    this.#pack();
    const lock = this.#cipher && this.#plain(this.#cipher.dictionary), table = this.reserve(), start = this.#length;
    this.#table = table.id;
    this.#places[table.id] = { at: start };
    const rows = new Uint8Array((this.#count + 1) * 7), view = new DataView(rows.buffer);
    view.setUint16(5, 0xffff);             // object 0 is the head of the free ones
    for (let id = 1; id <= this.#count; id++) {
      const place = this.#places[id];
      if (!place) continue;                // reserved and never written
      rows[id * 7] = place.stream === undefined ? 1 : 2;
      view.setUint32(id * 7 + 1, place.stream ?? place.at);
      view.setUint16(id * 7 + 5, place.stream === undefined ? 0 : place.at);
    }
    this.stream({ Type: name('XRef'), W: [1, 4, 2], Size: this.#count + 1, ID: this.#identity(), Encrypt: lock, ...trailer }, rows, table);
    this.#append(bytes(`startxref\n${start}\n%%EOF\n`));
    return concat(this.#parts);
  }
}
