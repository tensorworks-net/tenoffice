// The data that pivot tables are of as records, from the elements that SpreadsheetML has for it: see cache-read.ts.
import { parseReference } from '../../../core/package/references.ts';
import { attribute, child, elements, type XmlElement } from '../../../core/package/xml.ts';
import type { Writer } from '../../../core/ole/biff/bytes.ts';
import { RECORD, RecordWriter } from '../../../core/ole/biff/records.ts';
import { isLatin, writeLong } from '../../../core/ole/biff/text.ts';
import type { Tokens } from '../../biff/formula/write.ts';
import { GROUPS } from '../../biff/pivots.ts';
import { NAMES, withPlaces } from '../../biff/pivot-names.ts';
import { parseRange, sameName } from '../../refs.ts';
import { isYes, unescape } from '../../xlsx/fields.ts';
import { BUILTIN_NAMES } from '../names.ts';
import { writePath } from '../paths.ts';
import { LAST_COLUMN, LAST_ROW } from '../write/ranges.ts';
import { writeArea } from './areas.ts';
import {
  CACHE, CACHE_10, CACHE_12, CACHE_MORE, CACHE_STATE, CACHE_VERSION, END, ID, isLater, isSource, OF_CACHE, STREAM,
} from './shapes.ts';
import { adder, EXCEL_2003, NONE, putFields, untilVersion } from './table-write.ts';
import { writeValue } from './values.ts';

const SHEET = 1, OWN_SHEET = '\x02';
// Whether it is of cells. How to ask anything else for data is not in the model.
export const isOfCells = (root: XmlElement): boolean => child(root, 'x:cacheSource', 'x:worksheetSource') !== undefined;

type WriteFormula = (text: string) => Tokens | undefined;

// What goes among the records of the workbook. `number` is that of the stream with the data.
export function writeSource(records: RecordWriter, root: XmlElement, number: number): void {
  records.value(RECORD.SXStreamID, number);
  records.value(RECORD.SXVS, SHEET);
  const { ref, name, sheet, 'r:id': book } = child(root, 'x:cacheSource', 'x:worksheetSource')?.attributes ?? {};
  const range = parseRange(ref ?? ''), home = sheet === undefined ? undefined : unescape(sheet);
  const path = book !== undefined ? writePath(parseReference(book)?.target ?? '', home) : home === undefined ? '' : OWN_SHEET + home;
  const withPath = (out: Writer): void => {
    if (!path) return void out.u16(0);
    writeLong(out, path);
    if (path.startsWith(OWN_SHEET)) out.zeros(isLatin(path) ? 1 : 2);
  };
  const builtin = /^_xlnm\./i.test(name ?? '') ? BUILTIN_NAMES.findIndex((one) => sameName(one, name!.slice(6))) : -1;
  if (range) {
    const { top, bottom, left, right } = range;
    records.record(RECORD.DConRef, (out) => withPath(out.u16(Math.min(top, LAST_ROW)).u16(Math.min(bottom, LAST_ROW))
      .u8(Math.min(left, LAST_COLUMN)).u8(Math.min(right, LAST_COLUMN))));
  } else if (builtin >= 0) records.record(RECORD.DConBin, (out) => withPath(out.u8(builtin).zeros(3)));
  else records.record(RECORD.DConName, (out) => withPath(writeLong(out, unescape(name ?? ''))));

  const put = adder(records);
  put(OF_CACHE, ID, (out) => out.u32(number).u16(0));
  for (const [what, shape] of [CACHE_10, CACHE_VERSION]) put(OF_CACHE, what, (out) => putFields(out, root, shape));
  if (isLater(root)) {
    untilVersion(put, OF_CACHE, EXCEL_2003);
    for (const [what, shape] of [CACHE_12, CACHE_STATE]) put(OF_CACHE, what, (out) => putFields(out, root, shape));
    untilVersion(put, OF_CACHE, NONE);
  }
  put(OF_CACHE, END);
}

// The stream with the data.
export function writeData(root: XmlElement, rows: XmlElement | undefined, number: number, formula: WriteFormula): Uint8Array {
  const records = new RecordWriter(), count = rows ? elements(rows).length : root.attributes['recordCount'] ?? '0';
  const placed = withPlaces(root), fields = elements(child(placed, 'x:cacheFields'), 'x:cacheField');
  // Older versions are told that it is out of date
  const element = {
    ...placed, attributes: {
      ...placed.attributes, recordCount: String(count), [STREAM]: String(number),
      ...(isLater(root) && { invalid: '1', enableRefresh: '0' }),
    },
  };
  records.record(RECORD.SXDB, (out) => { putFields(out, element, CACHE); });
  records.record(RECORD.SXDBEx, (out) => { putFields(out, element, CACHE_MORE); });
  for (const item of elements(child(placed, 'x:calculatedItems'))) {
    writeFormula(records, item, formula);
    const area = child(item, 'x:pivotArea');
    if (area) writeArea(records, area, () => ({ axis: 1, position: 0 }));
    records.record(RECORD.SXFormula, (out) => out.u16(0).u16(Number(item.attributes['field'] ?? -1) & 0xffff));
  }
  const counts = differentIn(rows, fields.filter(isSource).length);
  for (const field of fields) writeField(records, field, isSource(field) ? counts.shift() : undefined, formula);
  if (rows) writeRows(records, rows, fields.filter(isSource).map(itemsOf));
  records.record(RECORD.EOF);
  return records.out.done;
}

const NAME_ERROR = Uint8Array.of(0x1c, 0x1d);
const MISSING = 2, IS_FORMULA = 1, IS_POSITION = 8, IS_RELATIVE = 16;

function writeFormula(records: RecordWriter, element: XmlElement, formula: WriteFormula): void {
  const tokens = formula(unescape(element.attributes['formula'] ?? ''))?.tokens ?? NAME_ERROR;
  const names = elements(child(element, NAMES));
  records.record(RECORD.SxFmla, (out) => out.u16(tokens.length).u16(names.length).bytes(tokens));
  for (const name of names) {
    const pairs = elements(child(name, 'pairs')), field = Number(attribute(name, 'field') ?? -1);
    records.record(RECORD.SxName, (out) =>
      out.u16(field < 0 && !pairs.length ? MISSING : 0).u16(field & 0xffff).u16(0xffff).u16(pairs.length));
    for (const { attributes } of pairs) {
      records.record(RECORD.SXPair, (out) => out.u16(Number(attributes['field'])).u16(Number(attributes['item']) & 0xffff).u16(0)
        .u16((isYes(attributes['isPosition']) ? IS_POSITION : 0) | (isYes(attributes['isRelative']) ? IS_RELATIVE : 0)
          | (isYes(attributes['isCalculated']) ? IS_FORMULA : 0)));
    }
  }
}

// How many different values each field has. Excel counts so far; LibreOffice leaves out fields that say nothing of it.
const MOST_COUNTED = 30;
function differentIn(rows: XmlElement | undefined, width: number): number[] {
  const found = Array.from({ length: width }, () => new Set<string>());
  for (const row of elements(rows)) {
    elements(row).forEach(({ name, attributes }, i) => {
      const values = found[i];
      if (values && values.size <= MOST_COUNTED) values.add(`${name} ${attributes['v']}`);
    });
  }
  return found.map(({ size }) => size);
}

const itemsOf = (field: XmlElement): number => elements(child(field, 'x:sharedItems')).length;
const MOST_NARROW = 255;                   // items that a byte can tell apart
// Excel asks for those that belong together: 0x80 is of blanks alone, 0x480 of texts, 0x980 of dates and blanks.
const FIELD_FLAGS = {
  listed: 1, uncounted: 2, parent: 8, range: 0x10, numbers: 0x20, whole: 0x40, texts: 0x80, limits: 0x100, wide: 0x200, others: 0x400, dates: 0x800,
  server: 0x2000, calculated: 0x8000,
};

function writeField(records: RecordWriter, field: XmlElement, different: number | undefined, formula: WriteFormula): void {
  const { attributes } = field, shared = child(field, 'x:sharedItems'), grouping = child(field, 'x:fieldGroup');
  const items = elements(shared), groups = elements(child(grouping, 'x:groupItems'));
  const range = child(grouping, 'x:rangePr'), places = elements(child(grouping, 'x:discretePr'));
  const parent = attribute(grouping, 'par'), count = groups.length || items.length;
  const says = (name: string, usual = '0'): boolean => shared !== undefined && isYes(attribute(shared, name) ?? usual);
  const dates = says('containsDate'), numbers = says('containsNumber') && !dates, isCalculated = attributes['formula'] !== undefined;
  const isUncounted = !count && different !== undefined && (different > MOST_COUNTED || !different);
  const flags: Record<keyof typeof FIELD_FLAGS, boolean> = {
    listed: count > 0, uncounted: isUncounted, parent: parent !== undefined, range: range !== undefined, numbers, whole: says('containsInteger'),
    texts: says('containsSemiMixedTypes', '1'), limits: numbers || dates, wide: items.length > MOST_NARROW,
    others: says('containsNonDate', '1'), dates,
    server: isYes(attributes['serverField']), calculated: isCalculated,
  };
  const all = (Object.keys(flags) as (keyof typeof flags)[]).reduce((sum, name) => sum | (flags[name] ? FIELD_FLAGS[name] : 0), 0);
  records.record(RECORD.SXFDB, (out) => writeLong(
    out.u16(all).u16(Number(parent ?? 0)).u16(Number(attribute(grouping, 'base') ?? 0))
      .u16(count || Math.min(different ?? 0, MOST_COUNTED))      .u16(groups.length).u16(places.length).u16(items.length),
    unescape(attributes['name'] ?? '').slice(0, 255)));
  records.value(RECORD.SXFDBType, Number(attributes['sqlType'] ?? 0) & 0xffff);
  if (isCalculated) return writeFormula(records, field, formula);
  for (const group of groups) writeValue(records, group);
  if (range) writeRange(records, range);
  else if (places.length) {
    records.record(RECORD.SxIsxoper, (out) => { for (const place of places) out.u16(Number(attribute(place, 'v') ?? 0)); });
  }
  for (const item of items) writeValue(records, item);
}

const AUTO_START = 1, AUTO_END = 2;
function writeRange(records: RecordWriter, { attributes }: XmlElement): void {
  const { autoStart = '1', autoEnd = '1', groupBy = 'range', groupInterval = '1' } = attributes;
  const by = Math.max(0, GROUPS.indexOf(groupBy));
  records.value(RECORD.SXRng, (isYes(autoStart) ? AUTO_START : 0) | (isYes(autoEnd) ? AUTO_END : 0) | (by << 2));
  for (const end of ['start', 'end']) {
    writeValue(records, by ? { name: 'x:d', attributes: { v: attributes[`${end}Date`] ?? '' }, children: [] }
      : { name: 'x:n', attributes: { v: attributes[`${end}Num`] ?? '0' }, children: [] });
  }
  if (by) records.value(RECORD.SXInt, Number(groupInterval) || 1);
  else writeValue(records, { name: 'x:n', attributes: { v: groupInterval }, children: [] });
}

// `items` has how many are listed for each field.
function writeRows(records: RecordWriter, rows: XmlElement, items: readonly number[]): void {
  const hasListed = items.some((count) => count > 0);
  for (const row of elements(rows)) {
    const cells = elements(row).slice(0, items.length);
    if (hasListed) {
      records.record(RECORD.SXDBB, (out) => {
        items.forEach((count, i) => {
          if (!count) return;
          const place = Number(attribute(cells[i], 'v') ?? 0) || 0;
          if (count > MOST_NARROW) out.u16(place);
          else out.u8(place);
        });
      });
    }
    cells.forEach((cell, i) => { if (!items[i]) writeValue(records, cell); });
  }
}
