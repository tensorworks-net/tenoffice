// The data that pivot tables are made of: a record for each row, with a value for each field, or its place among the
// field's items. How a value is stored follows from what the definition of the cache says of the field.
import { child, elements, escapeAttribute, isElement, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import type { Reader, Writer } from '../../core/ole/biff/bytes.ts';
import { isYes } from '../xlsx/fields.ts';
import { RECORD, type Records, type RecordWriter } from './records.ts';
import { VALUES } from './shapes/pivots.ts';

type Column = 'x:x' | 'x:n' | 'x:d' | 'x:s';

// Fields that are calculated, or groups of another field's items, are not in the data.
export function columnsOf(definition: XmlElement): Column[] {
  return [...elements(child(definition, 'x:cacheFields'), 'x:cacheField')].filter(({ attributes }) =>
    attributes['databaseField'] !== '0').map((field) => {
    const items = child(field, 'x:sharedItems'), { containsNumber, containsDate, containsString } = items?.attributes ?? {};
    if (items && elements(items).next().value) return 'x:x';
    if (isYes(containsNumber) && !isYes(containsDate)) return 'x:n';
    return isYes(containsDate) && containsString === '0' ? 'x:d' : 'x:s';
  });
}

const FORMS = new Map(VALUES.map((value) => [value[0], value] as const));
const INDEX = 26;

const element = (name: string, value: string | undefined): string =>
  (value === undefined ? `<${name}/>` : `<${name} v="${escapeAttribute(value)}"/>`);
const index = (reader: Reader): string => `<x:x v="${reader.u32()}"/>`;

// As text, because there can be millions of them.
export function readRecords(records: Records, columns: readonly Column[], damaged: () => void): XmlElement {
  const children: XmlNode[] = [];
  let open: string | undefined;            // a record whose values are records of their own
  const close = (): void => { if (open !== undefined) children.push({ raw: `<x:r>${open}</x:r>` }); open = undefined; };
  while (records.move() && records.type !== RECORD.EndPivotCacheRecords) {
    const { type } = records, value = VALUES[type - 20], reader = records.reader();
    if (type === RECORD.PCRRecord) {
      close();
      let text = '';
      try {
        for (const column of columns) text += column === 'x:x' ? index(reader) : element(column, FORMS.get(column)![1](reader));
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        damaged();
        break;
      }
      children.push({ raw: `<x:r>${text}</x:r>` });
    } else if (type === RECORD.PCRRecordDt) {
      close();
      open = '';
    } else if (open !== undefined && (value || type === INDEX)) {
      open += value ? element(value[0], value[1](reader)) : index(reader);
    }
  }
  close();
  return { name: 'x:pivotCacheRecords', attributes: { count: String(children.length) }, children };
}

export function writeRecords(records: RecordWriter, root: XmlElement, columns: readonly Column[]): void {
  const rows = [...elements(root, 'x:r')];
  records.record(RECORD.BeginPivotCacheRecords, (out) => out.u32(rows.length));
  for (const { children } of rows) {
    const values = children.filter(isElement);
    if (values.length === columns.length && values.every(({ name }, i) => name === columns[i])) {
      records.record(RECORD.PCRRecord, (out) => { for (const value of values) writeValue(out, value); });
      continue;
    }
    records.record(RECORD.PCRRecordDt);
    for (const value of values) {
      const at = VALUES.findIndex(([name]) => name === value.name);
      if (at >= 0 || value.name === 'x:x') records.record(at < 0 ? INDEX : 20 + at, (out) => writeValue(out, value));
    }
  }
  records.record(RECORD.EndPivotCacheRecords);
}

function writeValue(out: Writer, { name, attributes: { v = '' } }: XmlElement): void {
  if (name === 'x:x') out.u32(Number(v) || 0);
  else FORMS.get(name)?.[2](out, v);
}
