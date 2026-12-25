// Files of the formats that the corpus has none of, made from documents that it has: they are damaged like the others.
import { DocumentError } from '../../src/core/error.ts';
import * as sheets from '../../src/sheets/index.ts';
import * as word from '../../src/word/index.ts';
import type { App } from '../documents.ts';

interface Made { readonly from: string; readonly app: App; readonly format: string; make(data: Uint8Array): Promise<Uint8Array> }

const latin = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'latin1'));

// A web page as Word saves it in one file: every part of it with its kind and its place.
async function archive(data: Uint8Array): Promise<Uint8Array> {
  const page = Buffer.from(await word.write(await word.read(data), 'html')).toString('base64').replace(/.{76}/g, '$&\r\n');
  const part = (type: string, place: string, encoding: string, body: string): string =>
    `------=_x\r\nContent-Type: ${type}\r\nContent-Transfer-Encoding: ${encoding}\r\nContent-Location: file:///C:/x/${place}\r\n\r\n${body}\r\n`;
  return latin(`MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary="----=_x"; type="text/html"\r\n\r\n${part('text/html; charset="utf-8"', 'page.htm', 'base64', page)}`
    + `${part('text/css', 'page_files/style.css', 'quoted-printable', 'p.MsoNormal =7B margin: 0cm =7D')}------=_x--\r\n`);
}

// The first columns of a sheet as a table of dBASE III.
async function table(data: Uint8Array): Promise<Uint8Array> {
  const { grid } = (await sheets.read(data)).sheets[0]!, { bottom = 0, right = 0 } = grid.used ?? {}, count = Math.min(right + 1, 12), width = 14;
  if (!grid.used) throw new DocumentError('unsupported', 'The sheet is empty');
  const rows = Array.from({ length: Math.min(bottom + 1, 200) }, (_, row) => Array.from({ length: count }, (_, column) => String(grid.cell(row, column)?.value ?? '').slice(0, width)));
  const head = Buffer.alloc(33 + count * 32), numeric = Array.from({ length: count }, (_, column) => rows.every((row) => !row[column] || !Number.isNaN(Number(row[column]))));
  head.set([3, 124, 1, 31]);
  head.writeUInt32LE(rows.length, 4);
  head.writeUInt16LE(head.length, 8);
  head.writeUInt16LE(1 + count * width, 10);
  for (let column = 0; column < count; column++) {
    head.write(`F${column}`, 32 + column * 32, 'latin1');
    head.write(numeric[column] ? 'N' : 'C', 43 + column * 32, 'latin1');
    head.set([width, 0], 48 + column * 32);
  }
  head[head.length - 1] = 0x0d;
  return new Uint8Array(Buffer.concat([head, latin(`${rows.map((row) => ` ${row.map((text, i) => (numeric[i] ? text.padStart(width) : text.padEnd(width))).join('')}`).join('')}\x1a`)]));
}

export const MADE: Readonly<Record<string, Made>> = {
  html: { from: 'docx', app: 'word', format: 'html', make: async (data) => word.write(await word.read(data), 'html') },
  mht: { from: 'docx', app: 'word', format: 'mht', make: archive },
  md: { from: 'docx', app: 'word', format: 'md', make: async (data) => word.write(await word.read(data), 'md') },
  'html-of-sheets': { from: 'xlsx', app: 'sheets', format: 'html', make: async (data) => sheets.write(await sheets.read(data), 'html') },
  dbf: { from: 'xlsx', app: 'sheets', format: 'dbf', make: table },
};
