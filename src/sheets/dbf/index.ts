// Tables of dBASE, FoxPro and Clipper: a header that names the fields, and records of a fixed length. Memos are in a file of
// their own, so all that can be said of them is that they are not here.
import type { Format, ReadOptions } from '../../core/document/document.ts';
import { DocumentError } from '../../core/error.ts';
import { Allowance } from '../../core/limits.ts';
import { decode, decodeFile } from '../../core/package/encoding.ts';
import { createWorkbook } from '../create.ts';
import { internFormat } from '../format.ts';
import { toSerial } from '../formula/dates.ts';
import { GridBuilder, MAX_ROWS } from '../grid.ts';
import type { Cell, CellFormat, Workbook } from '../model.ts';

interface Field {
  readonly name: string;
  readonly type: string;
  readonly at: number;
  readonly length: number;
  readonly decimals: number;
}

// The language driver in the header says which code page the text is in.
const ENCODINGS: Readonly<Record<number, string>> = {
  0x01: 'cp437', 0x02: 'cp850', 0x03: 'windows-1252', 0x04: 'macintosh', 0x13: 'shift_jis', 0x4d: 'gbk', 0x4e: 'euc-kr',
  0x4f: 'big5', 0x50: 'windows-874', 0x57: 'windows-1252', 0x58: 'windows-1252', 0x59: 'windows-1252', 0x64: 'cp852',
  0x65: 'ibm866', 0x66: 'cp865', 0x78: 'big5', 0x79: 'euc-kr', 0x7a: 'gbk', 0x7b: 'shift_jis', 0x7c: 'windows-874',
  0x7d: 'windows-1255', 0x7e: 'windows-1256', 0x96: 'x-mac-cyrillic', 0xc8: 'windows-1250', 0xc9: 'windows-1251',
  0xca: 'windows-1254', 0xcb: 'windows-1253', 0xcc: 'windows-1257',
};
const DATE = internFormat({ number: 'yyyy-mm-dd' }),
  DATE_TIME = internFormat({ number: 'yyyy-mm-dd hh:mm:ss' }),
  HEADER = internFormat({ font: { bold: true } });
const UNIX_EPOCH_JULIAN = 2440588, UNIX_EPOCH_SERIAL = 25569;

export function readDbf(data: Uint8Array, options: ReadOptions & { readonly encoding?: string } = {}): Workbook {
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  if (data.length < 33) throw new DocumentError('damaged', 'This is not a dBASE table');
  const version = data[0]!, records = view.getUint32(4, true), start = view.getUint16(8, true), size = view.getUint16(10, true);
  const isDbase7 = (version & 7) === 4, step = isDbase7 ? 48 : 32, first = isDbase7 ? 68 : 32;
  if (start < 33 || size < 1 || start > data.length) throw new DocumentError('damaged', 'This is not a dBASE table');
  const encoding = options.encoding ?? ENCODINGS[data[29]!],
    end = start + Math.min(records, Math.floor((data.length - start) / size)) * size;
  // Without a driver the text says it: all of it together, for there may be little in one field
  const guessed = encoding ?? decodeFile(data.subarray(start, Math.min(end, start + 1_000_000))).encoding,
    read = (from: number, to: number): string => decode(data.subarray(from, to), guessed);

  const fields: Field[] = [];
  for (let at = first, offset = 1; at + step <= start && data[at] !== 0x0d && data[at] !== 0; at += step) {
    const long = isDbase7 ? 32 : 11,
      zero = data.subarray(at, at + long).indexOf(0),
      more = at + long,
      length = data[more + (isDbase7 ? 1 : 5)]!,
      decimals = data[more + (isDbase7 ? 2 : 6)]!;
    const type = String.fromCharCode(data[more]!),
      isLong = type === 'C' && !isDbase7 && decimals > 0; // Clipper and FoxPro: up to 64K
    fields.push({
      name: read(at, at + (zero < 0 ? long : zero)).trim(),
      type, at: offset,
      length: isLong ? length + decimals * 256 : length,
      decimals: isLong ? 0 : decimals,
    });
    offset += isLong ? length + decimals * 256 : length;
    if (offset > size) throw new DocumentError('damaged', 'The fields are wider than a record');
  }
  if (!fields.length) throw new DocumentError('damaged', 'The table has no fields');

  const grid = new GridBuilder(new Allowance('cells', options)), formats = fields.map(formatFor);
  fields.forEach(({ name }, column) => grid.cell(0, column, { value: name, format: HEADER }));
  let row = 1;
  for (let at = start; at < end && row < MAX_ROWS; at += size) {
    if (data[at] === 0x2a) continue;       // * : it has been deleted
    fields.forEach((field, column) => {
      const cell = readField(field, view, at + field.at, read, formats[column]);
      if (cell) grid.cell(row, column, cell);
    });
    row++;
  }
  if (fields.some(({ type }) => 'MGPOB'.includes(type) && type !== 'B' && type !== 'O'))
    options.onWarning?.({ message: 'The table has memos, which are in another file' });
  return createWorkbook({ sheets: [{ name: 'Sheet1', grid: grid.build(), view: { frozenRows: 1 } }] });
}

function formatFor({ type, decimals }: Field): CellFormat | undefined {
  if (type === 'D') return DATE;
  if (type === 'T' || type === '@') return DATE_TIME;
  return (type === 'N' || type === 'F') && decimals
    ? internFormat({ number: `0.${'0'.repeat(Math.min(decimals, 30))}` })
    : type === 'Y'
      ? internFormat({ number: '#,##0.00' })
      : undefined;
}

function readField(
  { type, length }: Field,
  view: DataView, at: number,
  read: (from: number, to: number) => string,
  format: CellFormat | undefined,
): Cell | undefined {
  if (at + length > view.byteLength) return undefined;
  const number = (value: number): Cell | undefined => (Number.isFinite(value) ? { value, ...(format && { format }) } : undefined);
  if (type === 'I' && length === 4) return number(view.getInt32(at, true));
  if ((type === 'B' && length === 8) || type === 'O') return length === 8 ? number(view.getFloat64(at, true)) : undefined;
  if (type === 'Y' && length === 8) return number(Number(view.getBigInt64(at, true)) / 10_000);
  if (type === 'T' && length === 8) {
    const day = view.getInt32(at, true),
      milliseconds = view.getInt32(at + 4, true);
    const serial = day - UNIX_EPOCH_JULIAN + UNIX_EPOCH_SERIAL;
    // Julian days have no 29 February 1900. Excel inserts it as day 60.
    return day ? number((serial <= 60 ? serial - 1 : serial) + milliseconds / 86_400_000) : undefined;
  }
  if ('MGP0'.includes(type)) return undefined;
  const text = read(at, at + length).replace(/(?<![\0 ])[\0 ]+$/, '');
  if (!text.trim()) return undefined;
  if (type === 'N' || type === 'F') {
    const value = Number(text.trim().replace(',', '.'));
    return Number.isNaN(value) ? { value: text.trim() } : number(value);
  }
  if (type === 'L') return /^[TtYyJj1]/.test(text) ? { value: true } : /^[FfNn0]/.test(text) ? { value: false } : undefined;
  const [, year, month, day] = (type === 'D' && /^(\d{4})(\d\d)(\d\d)$/.exec(text)) || [];
  return year ? number(toSerial(Number(year), Number(month), Number(day))) : { value: text };
}

export const dbf: Format<Workbook> = {
  id: 'dbf',
  extensions: ['dbf'],
  type: 'application/x-dbf',
  read: (data, options) => readDbf(data, options),
};
