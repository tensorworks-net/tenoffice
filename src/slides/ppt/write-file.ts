// The container of a .ppt that is written: the parts of the presentation one after another, each with its number, then the
// table of where they are and the record that leads to it (MS-PPT 2.1, 2.3).
import { writeOleProperties } from '../../core/document/ole-properties.ts';
import type { DocumentProperties } from '../../core/document/document.ts';
import { writeHiddenProperties } from '../../core/ole/encrypted-summary.ts';
import { bytes, concat, recordAt, utf16, writeRecord } from '../../core/ole/records.ts';
import { writeCfb, type CfbSource } from '../../core/package/cfb.ts';
import { newRc4 } from '../../core/package/crypto/binary.ts';
import { cipherPictures, HIDDEN, MAIN, PICTURES, USER } from './file.ts';
import { T } from './names.ts';

const CLASS = '64818D10-4F9B-11CF-86EA-00AA00B929E8';          // PowerPoint.Show.8
const FILE_VERSION = 0x03f4, MAJOR = 3, NOT_ENCRYPTED = 0xe391c05f, ENCRYPTED = 0xf3d1c4df, CONTAINER = 15;
const DOCUMENT = 1, MOST = 0xfff;          // parts in one entry of the table

export class Parts {
  readonly #parts: (Uint8Array | undefined)[] = [undefined];   // the first is the document, which comes last

  // The number of a part that is there already.
  add(part: Uint8Array): number {
    this.#parts.push(part);
    return this.#parts.length;
  }

  // The number for a part that others refer to before it is made.
  reserve(): number {
    this.#parts.push(undefined);
    return this.#parts.length;
  }
  set(number: number, part: Uint8Array): void { this.#parts[number - 1] = part; }

  // The main stream, and where in it the record is that leads to all else.
  write(document: Uint8Array, lastSlide: number, protection?: Protection): { readonly main: Uint8Array; readonly edit: number } {
    this.#parts[0] = document;
    const session = protection && this.add(writeRecord(T.CryptSession, protection.header, { version: CONTAINER }));
    const offsets: number[] = [], stream: Uint8Array[] = [];
    let at = 0;
    for (const [i, part = new Uint8Array()] of this.#parts.entries()) {
      offsets.push(at);
      stream.push(protection && i + 1 !== session ? protection.cipher.block(part, i + 1) : part);
      at += part.length;
    }
    const entries: Uint8Array[] = [];
    for (let first = 0; first < offsets.length; first += MOST) {
      const some = offsets.slice(first, first + MOST);
      entries.push(bytes('u4', ((first + 1) | (some.length << 20)) >>> 0, ...some));
    }
    const directory = writeRecord(T.PersistDirectory, entries), edit = at + directory.length;
    const last = [bytes('u4 u2 u1 u1 u4 u4 u4 u4 u2 u2', lastSlide, 0, 0, MAJOR, 0, at, DOCUMENT, offsets.length, 1, 0), ...(session === undefined ? [] : [bytes('u4', session)])];
    return { main: concat([...stream, directory, writeRecord(T.UserEdit, last)]), edit };
  }
}

type Protection = ReturnType<typeof newRc4>;

export interface Written {
  readonly parts: Parts;
  readonly document: Uint8Array;
  readonly lastSlide: number;              // the identifier of the slide that is shown on opening
  readonly pictures: Uint8Array;
  readonly properties: DocumentProperties;
  readonly store?: CfbSource['entries'];
  readonly password?: string | undefined;
}

const LONGEST_NAME = 255;

export function writeFile({ parts, document, lastSlide, pictures, properties, password, store = [] }: Written): Uint8Array<ArrayBuffer> {
  const protection = password ? newRc4(password) : undefined, { main, edit } = parts.write(document, lastSlide, protection);
  // Who saved it stands in a stream that is never encrypted, so a file with a password does not say.
  const name = (!protection && properties.lastAuthor?.slice(0, LONGEST_NAME)) || ' ', ansi = new TextEncoder().encode(name.replace(/[^\x20-\x7e]/g, '?'));
  const user = writeRecord(T.CurrentUser, concat([
    bytes('u4 u4 u4 u2 u2 u1 u1 u2', 20, protection ? ENCRYPTED : NOT_ENCRYPTED, edit, ansi.length, FILE_VERSION, MAJOR, 0, 0), ansi, bytes('u4', 8), utf16(name),
  ]));
  const summaries = protection ? writeHiddenProperties(properties, HIDDEN, protection.cipher) : writeOleProperties(properties);
  const shown = protection ? cipherPictures(pictures, recordAt(document, 0)!, protection.cipher, true) : pictures;
  return writeCfb({ clsid: CLASS, entries: [[USER, user], [MAIN, main], ...(shown.length ? [[PICTURES, shown] as const] : []), ...summaries, ...store] });
}
