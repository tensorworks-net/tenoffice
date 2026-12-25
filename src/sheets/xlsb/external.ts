// The part of another workbook that formulas refer to, or of a program that gives values (DDE, OLE): the names of sheets
// and of places, and the values that were there.
import { entryOf } from '../../core/entries.ts';
import { child, elements, isElement, textContent, type XmlElement } from '../../core/package/xml.ts';
import { cellName, parseArea, parseCell, prefixName, sameName } from '../refs.ts';
import type { Reader, Writer } from '../../core/ole/biff/bytes.ts';
import { cellError, errorCode } from '../../core/ole/biff/values.ts';
import { escape, isYes, unescape } from '../xlsx/fields.ts';
import { add, readNullable, readText, writeNullable, writeText, type Building } from './fields.ts';
import { RECORD, type Records, type RecordWriter } from './records.ts';

const WORKBOOK = 0, DDE = 1, OLE = 2;
const PLACE = 0x3a, AREA = 0x3b, ERROR = 0x1c; // what a name can stand for
const ADVISE = 2, PICTURE = 4, IS_OLE = 8, AS_ICON = 0x20;

type Value = readonly [type: string | undefined, text: string];

// A record that is damaged is told, and left out.
export function readExternalPart(records: Records, damaged: () => void): XmlElement | undefined {
  let root: Building | undefined, book: Building | undefined, kind = WORKBOOK;
  let item: Building | undefined, values: Building | undefined, sheet: Building | undefined, row: Building | undefined, at = 0;
  const sheets: string[] = [];
  const group = (name: string): Building =>
    (book!.children.find((node) => isElement(node) && node.name === name) as Building | undefined) ?? add(book!, name);
  const take = (type: number, reader: Reader): void => {
    if (type === RECORD.BeginSupBook) {
      kind = reader.u16();
      const first = readNullable(reader) ?? '', second = readNullable(reader) ?? '';
      root = { name: 'x:externalLink', attributes: {}, children: [] };
      book = kind === WORKBOOK ? add(root, 'x:externalBook', { 'r:id': first }) : kind === DDE
        ? add(root, 'x:ddeLink', { ddeService: escape(first), ddeTopic: escape(second) })
        : add(root, 'x:oleLink', { 'r:id': first, progId: escape(second) });
    }
    if (!root || !book) return;
    if (type === RECORD.SupTabs) {
      const names = add(book, 'x:sheetNames');
      for (let left = reader.u32(); left > 0; left--) {
        sheets.push(readText(reader));
        add(names, 'x:sheetName', { val: escape(sheets.at(-1)!) });
      }
    } else if (type === RECORD.SupNameStart) {
      const attributes = { name: escape(readText(reader)) };
      item = kind === WORKBOOK ? add(group('x:definedNames'), 'x:definedName', attributes) : kind === DDE
        ? add(group('x:ddeItems'), 'x:ddeItem', attributes) : add(group('x:oleItems'), 'x:oleItem', attributes);
    } else if (type === RECORD.SupNameFmla && item) {
      const place = reader.u32() ? readPlace(reader, sheets) : undefined;
      if (place) item.attributes['refersTo'] = `=${escape(place)}`;
    } else if (type === RECORD.SupNameBits && item) {
      const bits = reader.u16();
      if (kind === WORKBOOK) {
        const home = reader.u32();
        if (home > 0) item.attributes['sheetId'] = String(home - 1);
      } else {
        for (const [bit, name] of [
          [ADVISE, 'advise'], [PICTURE, 'preferPic'],
          ...(kind === DDE ? [[IS_OLE, 'ole']] as const : [[AS_ICON, 'icon']] as const),
        ] as const) if (bits & bit) item.attributes[name] = '1';
      }
    } else if (type === RECORD.SupNameValueStart && item) {
      values = add(item, 'x:values', { rows: String(reader.u32()), cols: String(reader.u32()) });
    } else if (type === RECORD.ExternTableStart) {
      sheet = add(group('x:sheetDataSet'), 'x:sheetData', { sheetId: String(reader.u32()) });
      if (reader.u8() & 1) sheet.attributes['refreshError'] = '1';
    } else if (type === RECORD.ExternRowHdr && sheet) row = add(sheet, 'x:row', { r: String((at = reader.u32()) + 1) });
    else if (type >= RECORD.ExternCellBlank && type <= RECORD.ExternCellString && row) {
      const name = cellName(at, reader.u32()), value = readValue(type - RECORD.ExternCellBlank, reader);
      add(add(row, 'x:cell', { r: name, ...(value?.[0] && { t: value[0] }) }), 'x:v', {}, value?.[1] ?? '');
      if (!value) row.children.pop();
    } else if (type >= RECORD.SupNameNum && type <= RECORD.SupNameBool && values) {
      const [kindOf, text] = readValue([1, 3, 4, 0, 2][type - RECORD.SupNameNum]!, reader) ?? ['nil', ''];
      add(add(values, 'x:value', kindOf ? { t: kindOf } : {}), 'x:val', {}, text);
    }
  };
  while (records.move()) {
    try {
      take(records.type, records.reader());
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      damaged();
    }
  }
  return root;
}

// What it is: nothing, a number, yes or no, an error, a text.
function readValue(kind: number, reader: Reader): Value | undefined {
  switch (kind) {
    case 1: return [undefined, String(reader.f64())];
    case 2: return ['b', reader.u8() ? '1' : '0'];
    case 3: return ['e', cellError(reader.u8()).error];
    case 4: return ['str', escape(readText(reader))];
    default: return undefined;
  }
}

// One place or a rectangle in a sheet of that workbook, with rows and columns as Excel 97 had them.
function readPlace(reader: Reader, sheets: readonly string[]): string | undefined {
  const token = reader.u8() & 0x7f;
  if (token !== PLACE && token !== AREA) return '#REF!';
  const first = reader.i16(), last = reader.i16(), sheet = sheets[first], end = sheets[last], isArea = token === AREA;
  const rows = isArea ? [reader.u16(), reader.u16()] : [reader.u16()], columns = rows.map(() => reader.u16());
  if (sheet === undefined) return '#REF!';
  const places = rows.map((row, i) => {
    const bits = columns[i]!, [, letters = '', digits = ''] = /^([A-Z]+)(\d+)$/.exec(cellName(row, bits & 0x3fff)) ?? [];
    return `${bits & 0x4000 ? '' : '$'}${letters}${bits & 0x8000 ? '' : '$'}${digits}`;
  });
  return prefixName({ sheet, ...(end !== undefined && last !== first && { last: end }) }) + places.join(':');
}

// ---- writing ----

export function writeExternalPart(records: RecordWriter, root: XmlElement): void {
  const book = child(root, 'x:externalBook'), dde = child(root, 'x:ddeLink'), ole = child(root, 'x:oleLink');
  const get = (from: XmlElement | undefined, name: string): string => unescape(entryOf(from?.attributes, name) ?? '');
  const sheets = [...elements(child(book, 'x:sheetNames'), 'x:sheetName')].map((sheet) => get(sheet, 'val'));
  records.record(RECORD.BeginSupBook, (out) => {
    if (dde) writeText(writeText(out.u16(DDE), get(dde, 'ddeService')), get(dde, 'ddeTopic'));
    else if (ole) writeText(writeText(out.u16(OLE), get(ole, 'r:id')), get(ole, 'progId'));
    else writeNullable(writeText(out.u16(WORKBOOK), get(book, 'r:id')), undefined);
  });
  if (dde || ole) {
    for (const item of elements(dde ? child(dde, 'x:ddeItems') : child(ole, 'x:oleItems'))) {
      writeItem(records, item, dde ? DDE : OLE);
    }
  } 
  else {
    records.record(RECORD.SupTabs, (out) => {
      out.u32(sheets.length);
      for (const name of sheets) writeText(out, name);
    });
    for (const name of elements(child(book, 'x:definedNames'), 'x:definedName')) {
      const { refersTo, sheetId } = name.attributes;
      records.record(RECORD.SupNameStart, (out) => writeText(out, get(name, 'name')));
      records.record(RECORD.SupNameFmla,
        (out) => writePlace(out, refersTo === undefined ? undefined : unescape(refersTo).replace(/^=/, ''), sheets));
      records.record(RECORD.SupNameBits, (out) => out.u16(0).u32(sheetId === undefined ? 0 : Number(sheetId) + 1).u8(0));
      records.record(RECORD.SupNameEnd);
    }
    for (const sheet of elements(child(book, 'x:sheetDataSet'), 'x:sheetData')) {
      records.record(RECORD.ExternTableStart,
        (out) => out.u32(Number(sheet.attributes['sheetId'] ?? 0)).u8(isYes(sheet.attributes['refreshError']) ? 1 : 0));
      for (const row of elements(sheet, 'x:row')) {
        records.record(RECORD.ExternRowHdr, (out) => out.u32(Number(row.attributes['r'] ?? 1) - 1));
        for (const cell of elements(row, 'x:cell')) {
          const { r = '', t } = cell.attributes, place = parseCell(r), kind = kindOf(t);
          if (place) {
            records.record(RECORD.ExternCellBlank + kind,
              (out) => writeValue(out.u32(place.column), kind, textContent(child(cell, 'x:v'))));
          }
        }
      }
      records.record(RECORD.ExternTableEnd);
    }
  }
  records.record(RECORD.EndSupBook);
}

const kindOf = (type: string | undefined): number =>
  (type === undefined || type === 'n' ? 1 : type === 'b' ? 2 : type === 'e' ? 3 : type === 'nil' ? 0 : 4);

function writeValue(out: Writer, kind: number, text: string): void {
  if (kind === 1) out.f64(Number(text) || 0);
  else if (kind === 2) out.u8(isYes(text) ? 1 : 0);
  else if (kind === 3) out.u8(errorCode(text));
  else if (kind === 4) writeText(out, unescape(text));
}

function writePlace(out: Writer, formula: string | undefined, sheets: readonly string[]): void {
  const area = formula ? parseArea(formula) : undefined, { from, to, sheet } = area ?? {};
  const at = (name: string | undefined): number => (name === undefined ? -1 : sheets.findIndex((one) => sameName(one, name)));
  const first = at(sheet?.sheet), last = sheet?.last === undefined ? first : at(sheet.last);
  const ends = from ? to ? [from, to] : [from] : [];
  if (formula === undefined) return void out.u32(0);
  if (!ends.length || first < 0 || last < 0 || ends.some(({ row, column }) => row > 0xffff || column > 0xff)) {
    return void out.u32(2).u8(ERROR).u8(errorCode('#REF!'));
  }
  out.u32(to ? 13 : 9).u8(to ? AREA : PLACE).u16(first).u16(last);
  for (const { row } of ends) out.u16(row);
  for (const { column, fixedColumn, fixedRow } of ends) out.u16(column | (fixedColumn ? 0 : 0x4000) | (fixedRow ? 0 : 0x8000));
}

function writeItem(records: RecordWriter, item: XmlElement, kind: number): void {
  const yes = (name: string): boolean => isYes(entryOf(item.attributes, name)), values = child(item, 'x:values');
  records.record(RECORD.SupNameStart, (out) => writeText(out, unescape(item.attributes['name'] ?? '')));
  records.record(RECORD.SupNameBits, (out) => {
    const own = kind === DDE ? (yes('ole') ? IS_OLE : 0) : 0x10 | (yes('icon') ? AS_ICON : 0);
    out.u16((yes('advise') ? ADVISE : 0) | (yes('preferPic') ? PICTURE : 0) | own).u32(0).u8(1);
  });
  if (values) {
    records.record(RECORD.SupNameValueStart,
      (out) => out.u32(Number(values.attributes['rows'] ?? 1)).u32(Number(values.attributes['cols'] ?? 1)));
    for (const value of elements(values, 'x:value')) {
      const of = kindOf(value.attributes['t']);
      records.record([RECORD.SupNameNil, RECORD.SupNameNum, RECORD.SupNameBool, RECORD.SupNameErr, RECORD.SupNameSt][of]!,
        (out) => writeValue(out, of, textContent(child(value, 'x:val'))));
    }
    records.record(RECORD.SupNameValueEnd);
  }
  records.record(RECORD.SupNameEnd);
}
