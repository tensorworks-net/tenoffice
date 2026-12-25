// The container of a .ppt that is written: the parts of the presentation one after another, each with its number, then the
// table of where they are and the record that leads to it (MS-PPT 2.1, 2.3).
import { SUMMARY, writeOleProperties } from '../../core/document/ole-properties.ts';
import type { DocumentProperties } from '../../core/document/document.ts';
import { bytes, concat, utf16, writeRecord } from '../../core/ole/records.ts';
import { writeCfb } from '../../core/package/cfb.ts';
import { MAIN, PICTURES, USER } from './file.ts';
import { T } from './names.ts';

const CLASS = '64818D10-4F9B-11CF-86EA-00AA00B929E8';          // PowerPoint.Show.8
const FILE_VERSION = 0x03f4, MAJOR = 3, NOT_ENCRYPTED = 0xe391c05f;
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
  write(document: Uint8Array, lastSlide: number): { readonly main: Uint8Array; readonly edit: number } {
    this.#parts[0] = document;
    const offsets: number[] = [], stream: Uint8Array[] = [];
    let at = 0;
    for (const part of this.#parts) {
      offsets.push(at);
      stream.push(part ?? new Uint8Array());
      at += part?.length ?? 0;
    }
    const entries: Uint8Array[] = [];
    for (let first = 0; first < offsets.length; first += MOST) {
      const some = offsets.slice(first, first + MOST);
      entries.push(bytes('u4', (first + 1) | (some.length << 20), ...some));
    }
    const directory = writeRecord(T.PersistDirectory, entries), edit = at + directory.length;
    const last = writeRecord(T.UserEdit, bytes('u4 u2 u1 u1 u4 u4 u4 u4 u2 u2', lastSlide, 0, 0, MAJOR, 0, at, DOCUMENT, offsets.length, 1, 0));
    return { main: concat([...stream, directory, last]), edit };
  }
}

export function writeFile({ main, edit }: { readonly main: Uint8Array; readonly edit: number }, pictures: Uint8Array, properties: DocumentProperties): Uint8Array<ArrayBuffer> {
  const { lastAuthor: name = ' ' } = properties, ansi = new TextEncoder().encode(name.replace(/[^\x20-\x7e]/g, '?'));
  const user = writeRecord(T.CurrentUser, concat([
    bytes('u4 u4 u4 u2 u2 u1 u1 u2', 20, NOT_ENCRYPTED, edit, ansi.length, FILE_VERSION, MAJOR, 0, 0), ansi, bytes('u4', 8), utf16(name),
  ]));
  const summaries = writeOleProperties(properties).toSorted(([a], [b]) => Number(b === SUMMARY) - Number(a === SUMMARY));
  return writeCfb({ clsid: CLASS, entries: [[USER, user], [MAIN, main], ...(pictures.length ? [[PICTURES, pictures] as const] : []), ...summaries] });
}
