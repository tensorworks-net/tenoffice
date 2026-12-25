// What the model says of pivot tables: where they are, which fields are in them, and what they were made from. The
// records themselves are kept (../kept.ts).
import { readStream, type CfbStorage } from '../../../core/package/cfb.ts';
import type { PivotCache, PivotTable, Scalar } from '../../model.ts';
import { prefixName, rangeName, type SheetPrefix } from '../../refs.ts';
import type { Reader } from '../../../core/ole/biff/bytes.ts';
import { errorName } from '../../../core/ole/biff/values.ts';
import { readPath } from '../paths.ts';
import { RECORD, Records } from '../../../core/ole/biff/records.ts';
import { UNICODE } from '../../../core/ole/biff/text.ts';
import { attempt, type Context } from './context.ts';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const FUNCTIONS = [undefined, 'count', 'average', 'max', 'min', 'product', 'countNums', 'stdDev', 'stdDevp', 'var', 'varp'];
const DATA_FIELD = -2;                     // on an axis: where the names of the data fields are
const NO_NAME = 0xffff;

const numbers = (reader: Reader): number[] =>
  Array.from({ length: reader.left >> 1 }, () => reader.i16()).map((field) => (field < 0 ? DATA_FIELD : field));

export function readPivotTables(
  kept: Uint8Array | undefined, code: (id: number) => string | undefined, context: Context,
): PivotTable[] {
  const tables: Mutable<PivotTable>[] = [], records = new Records(kept ?? new Uint8Array());
  let rows = 0, columns = 0;
  const handlers: Readonly<Record<number, (reader: Reader, table: Mutable<PivotTable>) => void>> = {
    [RECORD.SxIvd]: (reader, table) => {
      const fields = numbers(reader);
      if (rows) table.rowFields = fields;
      else if (columns) table.columnFields = fields;
      rows = 0;
    },
    [RECORD.SXPI]: (reader, table) => {
      table.pageFields = Array.from({ length: Math.trunc(reader.left / 6) }, () => {
        const field = reader.u16();
        reader.skip(4);
        return field;
      });
    },
    [RECORD.SXDI]: (reader, table) => {
      const field = reader.u16(), use = FUNCTIONS[reader.u16()], number = code(reader.skip(6).u16()), length = reader.u16();
      const name = length === NO_NAME ? '' : UNICODE.characters(reader, length);
      table.dataFields = [
        ...table.dataFields ?? [],
        { ...(name && { name }), field, ...(use && { function: use }), ...(number && number !== 'General' && { number }) },
      ];
    },
  };
  while (records.move()) attempt(context, 'A pivot table is damaged', undefined, () => {
    const reader = records.reader();
    if (records.type !== RECORD.SxView) {
      const table = tables.at(-1);
      if (table) handlers[records.type]?.(reader, table);
      return;
    }
    const top = reader.u16(), bottom = reader.u16(), left = reader.u16(), right = reader.u16(), cache = reader.skip(6).u16();
    rows = reader.skip(8).u16();
    columns = reader.u16();
    const length = reader.skip(14).u16();
    tables.push({
      name: UNICODE.characters(reader.skip(2), length), range: rangeName({ top, bottom, left, right }), cache: String(cache),
    });
  });
  return tables;
}

// Each is named in the stream of the workbook, and has its fields and data in a stream of its own.
export function readPivotCaches(
  kept: Uint8Array | undefined, storage: CfbStorage | undefined, context: Context,
): Record<string, PivotCache> {
  const caches: Mutable<PivotCache>[] = [], records = new Records(kept ?? new Uint8Array());
  while (records.move()) attempt(context, 'The source of a pivot table is damaged', undefined, () => {
    const reader = records.reader(), cache = caches.at(-1);
    if (records.type === RECORD.SXStreamID) {
      const data = storage && readStream(storage, `_SX_DB_CUR/${reader.u16().toString(16).toUpperCase().padStart(4, '0')}`);
      caches.push({ fields: data ? readFields(data) : [] });
    } else if (cache && !cache.source && records.type === RECORD.DConRef) {
      const top = reader.u16(), bottom = reader.u16(), left = reader.u8(), right = reader.u8();
      const sheet = sourceSheet(UNICODE.long(reader));
      cache.source = `${prefixName(sheet)}${rangeName({ top, bottom, left, right })}`;
    } else if (cache && !cache.source && records.type === RECORD.DConName) cache.source = UNICODE.long(reader);
  });
  return Object.fromEntries(caches.map((cache, i) => [String(i), cache]));
}

const OWN_SHEET = '\x02';
function sourceSheet(path: string): SheetPrefix {
  if (path.startsWith(OWN_SHEET)) return { sheet: path.slice(1) };
  const { target, sheet = '' } = readPath(path);
  return { book: target.split(/[\\/]/).at(-1)!, sheet };
}

const ITEMS: Readonly<Record<number, (reader: Reader) => Scalar | null>> = {
  [RECORD.SXNum]: (reader) => reader.f64(), [RECORD.SXInt]: (reader) => reader.i16(),
  [RECORD.SxBool]: (reader) => reader.u16() !== 0, [RECORD.SxErr]: (reader) => ({ error: errorName(reader.u16()) }),
  [RECORD.SXString]: (reader) => UNICODE.long(reader), [RECORD.SxNil]: () => null,
  [RECORD.SXDtr]: (reader) => {
    const [year, month, ...rest] = [reader.u16(), reader.u16(), reader.u8(), reader.u8(), reader.u8(), reader.u8()];
    const two = (value: number | undefined = 0): string => String(value).padStart(2, '0');
    return `${year}-${two(month)}-${two(rest[0])}T${rest.slice(1).map(two).join(':')}`;
  },
};

function readFields(data: Uint8Array): PivotCache['fields'] {
  const fields: { name: string; items?: (Scalar | null)[] }[] = [], records = new Records(data);
  while (records.move() && records.type !== RECORD.SXDBB && records.type !== RECORD.EOF) {
    try {
      const reader = records.reader(), item = ITEMS[records.type], field = fields.at(-1);
      if (records.type === RECORD.SXFDB) fields.push({ name: UNICODE.long(reader.skip(14)) });
      else if (item && field) (field.items ??= []).push(item(reader));
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  return fields;
}
