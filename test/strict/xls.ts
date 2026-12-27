// Whether an Excel file is as [MS-XLS] demands, for want of Excel: what Excel would refuse, LibreOffice and our own reader
// often forgive. It shares no code with the library's reader but what takes the stream out of the file and decrypts it.
// What Excel's own files do not keep to is not asked for here; test/xls-strict.corpus.ts finds out.
import { readCfb, readStream } from '../../src/core/package/cfb.ts';
import { openWorkbook } from '../../src/core/package/crypto/binary.ts';
import { ART, artRecords, checkDrawing, checkGroup, type ArtGroup, type ArtShape, type Tell } from './art.ts';
import { checkCfb } from './cfb.ts';
import { u16, u32 } from './values.ts';
import { checkCells, checkRanges } from './xls-cells.ts';
import { checkChart } from './xls-chart.ts';
import { checkGlobals, type Globals } from './xls-globals.ts';
import { checkRefused } from './xls-refused.ts';
import { CELLS, GRAMMAR, MORE, NAMES, SIZES, UNSAID } from './xls-records.ts';

export interface Problem { readonly rule: string; readonly detail?: string }

export interface XlsRecord {
  readonly name: string;
  readonly at: number;                     // where in the stream it begins, with its head of four bytes
  readonly data: Uint8Array;               // of the record itself
  readonly more: readonly Uint8Array[];    // of those that go on with it
  readonly isWrapped?: boolean;            // it was in another (FrtWrapper), as some have to be
}
export interface Part { readonly kind: number; readonly records: XlsRecord[]; readonly charts: Part[] }

const KINDS: Readonly<Record<number, string>> = { 0x05: 'GLOBALS', 0x10: 'WORKSHEET', 0x20: 'CHARTSHEET', 0x40: 'MACROSHEET' };

export function strictXls(data: Uint8Array, password?: string): Problem[] {
  const stream = readStream(readCfb(data), 'Workbook'), found = new Map<string, Problem>();
  if (!stream) return [{ rule: 'There is no workbook in the file' }];
  // Each rule once, with the first example.
  const tell: Tell = (rule, detail) => { if (!found.has(rule)) found.set(rule, { rule, ...(detail !== undefined && { detail: String(detail) }) }); };
  checkCfb(data, tell);
  const decrypt = openWorkbook(stream, password), [first, ...sheets] = partsOf(decrypt ? decrypt(stream) : stream, tell);
  if (first?.kind !== 0x05) return [{ rule: 'The workbook does not begin with what holds for all of it' }];
  checkOrder(first, tell);
  checkRefused(first.records, tell);
  // A second record of the same number goes on with the first as well.
  const groups = first.records.filter(({ name }) => name === 'MsoDrawingGroup').flatMap(({ data: own, more }) => [own, ...more]);
  const globals = checkGlobals(first, sheets, tell), group = checkArtGroup(groups, tell), shapes = new Set<number>();
  for (const sheet of sheets) checkSheet(sheet, globals, group, shapes, tell);
  // The pictures in headers and footers are drawings of their own, with shapes that count from the beginning.
  const ofHeaders = checkArtGroup(inHeaders(first), tell), theirs = new Set<number>();
  for (const sheet of sheets) checkArt(inHeaders(sheet), ofHeaders, theirs, tell);
  return [...found.values()];
}

export function partsOf(stream: Uint8Array, tell: Tell): Part[] {
  const all: Part[] = [], open: Part[] = [];
  let at = 0;
  while (at + 4 <= stream.length) {
    const type = u16(stream, at), length = u16(stream, at + 2), data = stream.subarray(at + 4, at + 4 + length), name = NAMES.get(type);
    // Zeros may fill the last sector.
    if (!open.length && type !== 0x809) {
      if (stream.subarray(at).some(Boolean)) tell('Something else than a part of the workbook is behind the last one', type.toString(16));
      break;
    }
    if (length > 8224) tell('A record is longer than 8224 bytes', name);
    if (!name) tell('There is no such record', type.toString(16));
    if (name === 'BOF') {
      const part: Part = { kind: u16(data, 2), records: [], charts: [] };
      (open.at(-1)?.charts ?? all).push(part);
      open.push(part);
    }
    const { records } = open.at(-1)!, last = records.at(-1);
    if (name && MORE.has(name) && last) (last.more as Uint8Array[]).push(data);
    else if (name === 'FrtWrapper') records.push({ name: NAMES.get(u16(data, 4)) ?? 'FrtWrapper', at, data: data.subarray(8), more: [], isWrapped: true });
    else records.push({ name: name ?? type.toString(16), at, data, more: [] });
    if (type >= 0x800 && type < 0x1000 && name !== 'BOF' && u16(data) !== type && !name?.startsWith('Continue')) tell('A later record does not repeat its number', name);
    if (name === 'EOF') open.pop();
    at += 4 + length;
  }
  if (open.length) tell('A part of the workbook has no end', open.at(-1)!.kind);
  return all;
}

// In Excel's files (pfs.xls, dates-1904.xls) one set of printer settings can be two Pls records. These are
// the pairs of tags seen at their start in the corpus. Two ordinary Windows settings (tag zero) are still a mistake.
function secondPls(record: XlsRecord, before: XlsRecord | undefined): boolean {
  return record.name === 'Pls' && before?.name === 'Pls' && u16(record.data) === 1 && [0x11, 0x13, 0x1003].includes(u16(before.data));
}

// Whether the records follow each other as they may, and are as long as they have to be.
function checkOrder({ kind, records }: Part, tell: Tell): void {
  const isDialog = kind === 0x10 && ((records.find(({ name }) => name === 'WsBool')?.data[0] ?? 0) & 0x10) !== 0, rule = isDialog ? 'DIALOGSHEET' : KINDS[kind];
  if (!rule) { if (kind !== 6) tell('A part of the workbook is of a kind that there is not', kind); return; }
  const isCell = kind === 0x20 ? () => false : ({ name }: XlsRecord) => CELLS.has(name);
  const others = records.filter((record, i) => !UNSAID.has(record.name) && !(isCell(record) && i && isCell(records[i - 1]!)) && !secondPls(record, records[i - 1]));
  const names = others.map((record) => (isCell(record) ? 'Cells' : record.name));
  for (const { at, missing } of GRAMMAR.mistakes(rule, names)) {
    const after = `after ${names.slice(Math.max(0, at - 3), at).join(' ')}`;
    for (const one of missing) tell(`Missing in ${rule}: ${one}`, `${after}, before ${names[at] ?? 'the end'}`);
    if (!missing.length) tell(`Out of place in ${rule}: ${names[at] ?? 'the end'}`, after);
  }
  for (const { name, data, isWrapped } of records) {
    const size = SIZES.get(name);
    if (size !== undefined && !isWrapped && size !== data.length) tell(`A record has not the length that it has to: ${name}`, `${data.length} for ${size}`);
  }
}

export const joined = ({ data, more }: XlsRecord): Uint8Array => (more.length ? new Uint8Array(Buffer.concat([data, ...more])) : data);

const inHeaders = ({ records }: Part): Uint8Array[] => records.flatMap(({ name, data }) => (name === 'HFPicture' ? [data.subarray(14)] : []));

function checkArtGroup(parts: readonly Uint8Array[], tell: Tell): ArtGroup | undefined {
  if (!parts.length) return undefined;
  const [group] = artRecords(new Uint8Array(Buffer.concat(parts)), tell, 'the group of drawings');
  return group?.type === ART.group ? checkGroup(group, undefined, tell) : void tell('The group of drawings is something else');
}

function checkArt(parts: readonly Uint8Array[], group: ArtGroup | undefined, known: Set<number>, tell: Tell): readonly ArtShape[] {
  if (!parts.length) return [];
  const [drawing, ...others] = artRecords(new Uint8Array(Buffer.concat(parts)), tell);
  if (!group) tell('A sheet has a drawing, but the workbook has no group of them');
  else if (drawing?.type !== ART.drawing || others.length) tell('What is in a sheet is not one drawing', drawing?.type.toString(16));
  else return checkDrawing(drawing, group, known, tell);
  return [];
}

function checkSheet(sheet: Part, globals: Globals, art: ArtGroup | undefined, shapes: Set<number>, tell: Tell): void {
  checkOrder(sheet, tell);
  if (sheet.kind === 0x20) checkChart(sheet, globals, tell);
  else {
    checkCells(sheet, globals, tell);
    checkRanges(sheet, tell);
  }
  // What Excel does not open, though [MS-XLS] asks for the length of what follows: see test/office.test.ts.
  for (const { name, data } of sheet.records) if (/^Feature1[12]$/.test(name) && u32(data, 21) !== 0) tell('A table says how long it is', u32(data, 21));
  checkRefused(sheet.records, tell);
  checkObjects(sheet, art, shapes, tell);
  for (const chart of sheet.charts) checkSheet(chart, globals, art, shapes, tell);
}

// The drawing of a sheet, cut up so that each shape is in front of its object. What of it begins in a record that is full goes
// on behind the object, or its text, and then says of itself only that it goes on.
function drawingOf(records: readonly XlsRecord[]): { readonly parts: readonly Uint8Array[]; readonly afterwards: ReadonlySet<XlsRecord> } {
  const parts: Uint8Array[] = [], afterwards = new Set<XlsRecord>();
  for (const record of records) {
    const own = record.name === 'MsoDrawing' ? [record.data, ...record.more] : record.name === 'Obj' ? record.more : record.name === 'TxO' ? record.more.slice(textOf(record).parts) : [];
    if (own.length && record.name !== 'MsoDrawing') afterwards.add(record);
    parts.push(...own);
  }
  return { parts, afterwards };
}

const NOTE = 0x19, CHART = 5;
// Each object has a shape, in the same order, and each note an object with a text.
function checkObjects({ records, charts }: Part, art: ArtGroup | undefined, known: Set<number>, tell: Tell): void {
  const { parts, afterwards } = drawingOf(records), kinds = new Map<number, number>(), withText = new Set<number>();
  let last = 0, texts = 0, inCharts = 0;
  for (const [i, record] of records.entries()) {
    const { name, data } = record;
    if (name === 'Obj') {
      if (u16(data) !== 0x15 || u16(data, 2) !== 0x12) tell('An object does not begin with what it is', u16(data).toString(16));
      last = u16(data, 6);
      if (kinds.has(last)) tell('Two objects have the same number', last);
      kinds.set(last, u16(data, 4));
      if (u16(data, 4) === CHART) inCharts++;
      checkParts(data, tell);
      const before = records[i - 1];
      if (before?.name !== 'MsoDrawing' && !(before && afterwards.has(before))) tell('An object does not follow its shape', before?.name);
    }
    if (name === 'TxO') {
      texts++;
      withText.add(last);
      checkText(record, tell);
    }
  }
  if (inCharts !== charts.length) tell('There are not as many charts as objects for them', `${charts.length} for ${inCharts}`);
  for (const { name, data } of records) {
    if (name !== 'Note') continue;
    const id = u16(data, 6), author = u16(data, 8);
    if (kinds.get(id) !== NOTE) tell('A note has no object', id); else if (!withText.has(id)) tell('A note has no text', id);
    if (author > 54) tell('The author of a note has a name of another length than is allowed', author); // Excel 2021 writes 0 where there is none
  }
  if (!parts.length) return;
  const shapes = checkArt(parts, art, known, tell), has = (shape: ArtShape, type: number): boolean => shape.record.children.some((one) => one.type === type);
  const clients = shapes.filter((shape) => has(shape, ART.client)).length, boxes = shapes.filter((shape) => has(shape, ART.text)).length;
  if (clients !== kinds.size) tell('There are not as many objects as shapes for them', `${kinds.size} for ${clients}`);
  if (boxes !== texts) tell('There are not as many texts as shapes for them', `${texts} for ${boxes}`);
  for (const [i, shape] of shapes.entries()) if (i && shape.isTop && !has(shape, ART.anchor)) tell('A shape does not say where it is in the sheet', shape.id);
}

const LISTS = [0x0b, 0x12, 0x14];          // of these the last part does not say how long it is
function checkParts(data: Uint8Array, tell: Tell): void {
  let at = 0;
  while (at + 4 <= data.length) {
    const type = u16(data, at), size = u16(data, at + 2);
    if (type === 0) break;
    if (type === 0x13 && LISTS.includes(u16(data, 4))) return;
    at += 4 + size;
  }
  if (at + 4 !== data.length) tell('The parts of an object do not fill it', `${at + 4} of ${data.length}, kind ${u16(data, 4)}`);
}

// How many records the letters of a text take, and with their looks; `left` are the letters that are not there.
function textOf({ data, more }: XlsRecord): { readonly letters: number; readonly parts: number; readonly left: number } {
  let left = u16(data, 10), letters = 0;
  for (; left > 0 && letters < more.length; letters++) left -= (more[letters]!.length - 1) / (more[letters]![0]! & 1 ? 2 : 1);
  let parts = letters;
  for (let looks = u16(data, 10) ? u16(data, 12) : 0; looks > 0 && parts < more.length; parts++) looks -= more[parts]!.length;
  return { letters, parts, left };
}

function checkText(record: XlsRecord, tell: Tell): void {
  const { data, more } = record, count = u16(data, 10), size = u16(data, 12), { letters, parts, left } = textOf(record);
  if (left !== 0) tell('A text has not as many letters as it says', `${count - left} for ${count}`);
  if (count ? size < 16 || size % 8 : size) tell('A text says that it has no looks, or half of one', `${size} bytes for ${count} letters`);
  if (!count) return;
  const looks = new Uint8Array(Buffer.concat(more.slice(letters, parts)));
  if (looks.length !== size) tell('A text has not as many looks as it says', `${looks.length} for ${size}`);
  else if (u16(looks, size - 8) !== count) tell('The looks of a text do not end where it does', `${u16(looks, size - 8)} for ${count}`);
}
