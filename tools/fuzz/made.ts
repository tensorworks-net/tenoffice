// Files of the formats that the corpus has none of, made from documents that it has: they are damaged like the others.
import { DocumentError } from '../../src/core/error.ts';
import * as sheets from '../../src/sheets/index.ts';
import * as visio from '../../src/visio/index.ts';
import * as word from '../../src/word/index.ts';
import { recordsOf, type Fill } from '../../src/sheets/lotus/testing.ts';
import { cellName } from '../../src/sheets/refs.ts';
import { writeCfb } from '../../src/core/package/cfb.ts';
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

// The spreadsheets before Excel: the values of the first sheet, each in a record of its own.
type Value = string | number;
async function valuesOf(data: Uint8Array): Promise<(readonly [row: number, column: number, value: Value])[]> {
  const { grid } = (await sheets.read(data)).sheets[0]!, values: (readonly [number, number, Value])[] = [];
  for (const [row, column, { value }] of grid.cells()) {
    if (value !== undefined && row < 200 && column < 40) values.push([row, column, typeof value === 'number' ? value : String(value).slice(0, 40)]);
  }
  if (!values.length) throw new DocumentError('unsupported', 'The sheet is empty');
  return values;
}
const END = [0x01] as const, zeroed = (sign: number, value: string): Fill => (out) => out.u8(sign).latin(value).u8(0);
const number = (value: number): Fill => (out) => out.f64(value);

async function wk1(data: Uint8Array): Promise<Uint8Array> {
  return recordsOf([0x00, (out) => out.u16(0x0406)], [0x07, (out) => out.zeros(4).u8(0x71).u8(0).u16(9).zeros(23)], [0x08, (out) => out.u16(1).u8(20)],
    ...(await valuesOf(data)).map(([row, column, value]): readonly [number, Fill] => [typeof value === 'number' ? 0x0e : 0x0f, (out) => (typeof value === 'number' ? number(value) : zeroed(0x27, value))(out.u8(0x82).u16(column).u16(row))]), END);
}
async function wk4(data: Uint8Array): Promise<Uint8Array> {
  return recordsOf([0x00, (out) => out.u16(0x1005).u16(4).zeros(6).u8(1).u8(3).u32(0).u8(1).zeros(9)], [0x23, (out) => zeroed(0, 'One')(out.u16(14_000).u8(0))], [0x07, (out) => out.zeros(4).u8(1).u8(20)], [0x13, (out) => out.zeros(4).u8(0x32).zeros(2).u8(0x80).u8(9)],
    [0x106], [0x106], [0x800, (out) => out.u32(1)], [0x106], [0x800, (out) => out.u32(3)], [0x106], [0x800, (out) => out.u32(9)], [0x801, (out) => out.u8(0x82).zeros(3)], [0x107], [0x107], [0x295], [0x106], [0x800, (out) => out.u32(2)], [0x801, (out) => out.u16(0).u16(1).u16(900).zeros(6)],
    ...(await valuesOf(data)).map(([row, column, value]): readonly [number, Fill] => [typeof value === 'number' ? 0x27 : 0x16, (out) => (typeof value === 'number' ? number(value) : zeroed(0x27, value))(out.u16(row).u8(0).u8(column))]), END);
}
async function wb1(data: Uint8Array): Promise<Uint8Array> {
  return recordsOf([0x00, (out) => out.u16(0x1002)], [0xe6, (out) => zeroed(0x4e, '9,990.0')(out.u16(1))], [0xce, (out) => out.u8(0x71).zeros(11)], [0xca, (out) => out.u8(0)], [0xcc, (out) => zeroed(0x41, '')(out)], [0xd8, (out) => out.u16(1).u16(2000)],
    ...(await valuesOf(data)).map(([row, column, value]): readonly [number, Fill] => [typeof value === 'number' ? 0x0e : 0x0f, (out) => (typeof value === 'number' ? number(value) : zeroed(0x27, value))(out.u8(column).u8(0).u16(row).u16(8))]), [0xcb], END);
}
async function qpw(data: Uint8Array): Promise<Uint8Array> {
  const values = await valuesOf(data), texts = [...new Set(values.flatMap(([, , value]) => (typeof value === 'string' ? [value] : [])))], said = (text: string): Fill => (out) => out.u16(text.length).u8(0).latin(text).u8(0);
  const columns = [...new Set(values.map(([, column]) => column))].flatMap((column): (readonly [number, Fill?])[] => [[0xa01, (out) => out.u16(column).zeros(8)],
    ...values.filter(([, at]) => at === column).map(([row, , value]): readonly [number, Fill] => [0xc01, (out) => (typeof value === 'number' ? out.u32(row).u32(1).u8(0x85).u16(0).f64(value) : out.u32(row).u32(1).u8(0x47).u16(1).u32(texts.indexOf(value) + 1))]), [0xa02]]);
  const content = recordsOf([0x01, (out) => out.latin('QPW9').zeros(10)], [0x0a, (out) => out.u32(1).u16(1).u16(0x22).zeros(26)], [0x407, (out) => { out.u32(texts.length).zeros(8); for (const text of texts) said(text)(out); }],
    [0x601, (out) => said('Data')(out.u16(0).zeros(16))], [0x635, (out) => out.u32(0).u32(9).u16(900)], ...columns, [0x602], [0x02]);
  return writeCfb({ entries: [['NativeContent_MAIN', content]] });
}

const inLines = (text: string): string => text.replaceAll('\\', '\\b').replaceAll(':', '\\c').replaceAll('\n', '\\n');
const eth = async (data: Uint8Array): Promise<Uint8Array> => new TextEncoder().encode(['socialcalc:version:1.5', ...(await valuesOf(data)).map(([row, column, value]) => `cell:${cellName(row, column)}:${typeof value === 'number' ? 'v' : 't'}:${inLines(String(value))}:ntvf:1`),
  'col:A:w:120', 'sheet:c:9:r:9:ntvf:1', 'valueformat:1:#,##0.00', ''].join('\n'));
async function prn(data: Uint8Array): Promise<Uint8Array> {
  const lines: string[][] = [];
  for (const [row, column, value] of await valuesOf(data)) (lines[row] ??= [])[column] = String(value).slice(0, 11);
  return new TextEncoder().encode(Array.from(lines, (line = []) => Array.from(line, (field = '') => field.padEnd(12)).join('').trimEnd()).join('\r\n'));
}

export const MADE: Readonly<Record<string, Made>> = {
  excalidraw: { from: 'vsdx', app: 'visio', format: 'excalidraw', make: async (data) => visio.write(await visio.read(data), 'excalidraw') },
  vdx: { from: 'vsdx', app: 'visio', format: 'vdx', make: async (data) => visio.write(await visio.read(data), 'vdx') },
  html: { from: 'docx', app: 'word', format: 'html', make: async (data) => word.write(await word.read(data), 'html') },
  mht: { from: 'docx', app: 'word', format: 'mht', make: archive },
  md: { from: 'docx', app: 'word', format: 'md', make: async (data) => word.write(await word.read(data), 'md') },
  'html-of-sheets': { from: 'xlsx', app: 'sheets', format: 'html', make: async (data) => sheets.write(await sheets.read(data), 'html') },
  dbf: { from: 'xlsx', app: 'sheets', format: 'dbf', make: table },
  wk1: { from: 'xlsx', app: 'sheets', format: 'wk1', make: wk1 },
  wk4: { from: 'xlsx', app: 'sheets', format: 'wk4', make: wk4 },
  wb1: { from: 'xlsx', app: 'sheets', format: 'wb1', make: wb1 },
  qpw: { from: 'xlsx', app: 'sheets', format: 'qpw', make: qpw },
  eth: { from: 'xlsx', app: 'sheets', format: 'eth', make: eth },
  prn: { from: 'xlsx', app: 'sheets', format: 'prn', make: prn },
};
