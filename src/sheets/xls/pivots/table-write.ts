// Pivot tables as records, from the elements that SpreadsheetML has for them: see shapes.ts.
import { entryOf } from '../../../core/entries.ts';
import { attribute, child, elements, type XmlElement } from '../../../core/package/xml.ts';
import type { Writer } from '../../../core/ole/biff/bytes.ts';
import { RECORD, RecordWriter } from '../../../core/ole/biff/records.ts';
import { UNICODE } from '../../../core/ole/biff/text.ts';
import { AXES, ITEMS } from '../../biff/pivots.ts';
import type { CellFormat } from '../../model.ts';
import { isYes, unescape } from '../../xlsx/fields.ts';
import { writeExtended, type IndexOf } from '../differential.ts';
import { writeArea, type PlaceOf } from './areas.ts';
import { writeFilters, type Put } from './filters.ts';
import {
  BEFORE_12, CALCULATED, COLUMN_CAPTION, DATA, END, FIELD, FIELD_12, FIELD_BEFORE_12, FIELD_MORE, FIELD_SHOWS, ID, isLater, ITEM,
  OF_FIELD, OF_VIEW, PAGE, ROW_CAPTION, SORTED_BY, TABLE_STYLE, TAG, UNTIL, VERSION_10, VERSION_12, VIEW, VIEW_9, VIEW_MORE,
  writeAdded, type Addition, type Book, type Field,
} from './shapes.ts';

const HAS_NEWER = 2;                       // something that older versions do not know
const BOOK: Book = { text: UNICODE };
export const putFields = (out: Writer, element: XmlElement, fields: readonly Field[]): Writer => {
  for (const field of fields) field.write(out, { element }, BOOK);
  return out;
};
export const adder = (records: RecordWriter): Put => (kind, what, write) => records.record(RECORD.SXAddl, (out) => {
  out.u16(RECORD.SXAddl).u16(0).u8(kind).u8(what);
  if (write) write(out);
  else out.zeros(6);
});
// What follows is for versions after this one, or for all again.
export const untilVersion = (put: Put, kind: number, version: number): void => put(kind, UNTIL, (out) => out.u8(version).zeros(5));
export const EXCEL_2003 = 2, NONE = 0xff;

export interface TableTarget {
  readonly records: RecordWriter;
  readonly cache: number;                  // the place in the workbook of the data that it is of
  readonly names: readonly string[];       // of the fields of the data
  isCalculated(field: number): boolean;
  differential(id: number): CellFormat | undefined;
  readonly color: IndexOf;
}

export function writeTable(root: XmlElement, target: TableTarget): void {
  const { records, cache, names, isCalculated } = target, put = adder(records);
  const record = (type: number, element: XmlElement, shape: readonly Field[]): void =>
    records.record(type, (out) => { putFields(out, element, shape); });
  const list = (name: string, within = root): readonly XmlElement[] => elements(child(within, name));
  const axes = ['x:rowFields', 'x:colFields'].map((name) => list(name).map((field) => Number(attribute(field, 'x') ?? 0)));

  record(RECORD.SxView, { ...root, attributes: { ...root.attributes, cacheId: String(cache) } }, VIEW);
  list('x:pivotFields').forEach((given, i) => {
    const sorted = attribute(child(given, 'x:autoSortScope', 'x:pivotArea', 'x:references', 'x:reference', 'x:x'), 'v');
    const field = {
      ...given, attributes: {
        ...given.attributes, ...(sorted !== undefined && { [SORTED_BY]: sorted }),
        ...(isCalculated(i) && { [CALCULATED]: '1' }),
      },
    };
    record(RECORD.Sxvd, field, FIELD);
    for (const item of list('x:items', field)) record(RECORD.SXVI, item, ITEM);
    record(RECORD.SXVDEx, field, FIELD_MORE);
  });
  for (const axis of axes) {
    if (axis.length) records.record(RECORD.SxIvd, (out) => { for (const field of axis) out.u16(field & 0xffff); });
  }
  const pages = list('x:pageFields');
  if (pages.length) records.record(RECORD.SXPI, (out) => { for (const page of pages) putFields(out, page, PAGE); });
  for (const data of list('x:dataFields')) record(RECORD.SXDI, data, DATA);
  const lines = ['x:rowItems', 'x:colItems'].map((name) => list(name)), severalData = list('x:dataFields').length > 1;
  if (lines.some(({ length }) => length)) {
    lines.forEach((some, i) => records.record(RECORD.SXLI, (out) => writeLines(out, some, axes[i]!, severalData)));
  }
  record(RECORD.SXEx, root, VIEW_MORE);
  writeFormats(root, target, axes);
  records.record(RECORD.QsiSXTag, (out) => { putFields(out.u16(RECORD.QsiSXTag).u16(0).u16(1), root, TAG); });
  records.record(RECORD.SXViewEx9, (out) =>
    putFields(out.u16(RECORD.SXViewEx9).u16(list('x:filters').length ? HAS_NEWER : 0), root, VIEW_9));

  const addition = (kind: number, element: XmlElement, [what, shape]: Addition): void =>
    put(kind, what, (out) => putFields(out, element, shape));
  put(OF_VIEW, ID, (out) => writeAdded(out, unescape(root.attributes['name'] ?? '')));
  addition(OF_VIEW, root, VERSION_10);
  if (isOf12(root)) {
    addition(OF_VIEW, root, VERSION_12);
    list('x:pivotFields').forEach((field, i) => {
      put(OF_FIELD, ID, (out) => writeAdded(out, names[i] ?? ''));
      addition(OF_FIELD, field, FIELD_12);
      untilVersion(put, OF_FIELD, EXCEL_2003);
      if (isYes(field.attributes['autoShow'])) addition(OF_FIELD, field, FIELD_SHOWS);
      untilVersion(put, OF_FIELD, NONE);
      put(OF_FIELD, END);
    });
    if (child(root, 'x:pivotTableStyleInfo')) addition(OF_VIEW, root, TABLE_STYLE);
    for (const [name, one] of [['rowHeaderCaption', ROW_CAPTION], ['colHeaderCaption', COLUMN_CAPTION]] as const) {
      if (root.attributes[name]) addition(OF_VIEW, root, one);
    }
    untilVersion(put, OF_VIEW, EXCEL_2003);
    writeFilters(put, root, BOOK);
    untilVersion(put, OF_VIEW, NONE);
  }
  put(OF_VIEW, END);
}

// Whether it says anything that Excel 2003 did not know of.
const has = ({ attributes }: XmlElement, usual: Readonly<Record<string, string>>): boolean =>
  Object.entries(usual).every(([name, value]) => entryOf(attributes, name) === value);
const isOf12 = (root: XmlElement): boolean =>
  isLater(root) || !has(root, BEFORE_12) || elements(child(root, 'x:pivotFields')).some((field) => !has(field, FIELD_BEFORE_12));

// See the reader for what a line is made of.
const [GRAND, BLANK] = [ITEMS.indexOf('grand'), ITEMS.indexOf('blank')], NOT_THERE = 0x7fff, VALUES = -2;
const SUBTOTAL = 0x200, IS_GRAND = 0x800, DATA_ON_AXIS = 0x1000, OF_DATA = 1;

function writeLines(out: Writer, lines: readonly XmlElement[], fields: readonly number[], severalData: boolean): void {
  let last = fields.map(() => 0);
  const data = fields.indexOf(VALUES);
  for (const line of lines) {
    const { t = 'data', r, i } = line.attributes, kind = Math.max(0, ITEMS.indexOf(t)), isGrand = kind === GRAND;
    const own = elements(line, 'x:x').map((item) => Number(attribute(item, 'v') ?? 0) || 0), same = Number(r ?? 0) || 0;
    const items = [...last.slice(0, same), ...own].slice(0, fields.length), count = isGrand ? 1 : items.length;
    const onAxis = severalData && data >= 0 && kind !== BLANK, isSubtotal = kind > 0 && kind <= GRAND;
    const ofData = onAxis && (isGrand || (isSubtotal && same < data));
    out.u16(same).u16(kind).u16(count).u16((ofData ? OF_DATA : 0) | (((Number(i ?? 0) || 0) & 0xff) << 1)
      | (isSubtotal ? SUBTOTAL : 0) | (isGrand ? IS_GRAND : 0) | (onAxis ? DATA_ON_AXIS : 0));
    last = fields.map((_, at) => items[at] ?? 0);
    for (const item of last) out.u16(Math.min(item, NOT_THERE));
  }
}

function writeFormats(root: XmlElement, { records, differential, color }: TableTarget, axes: readonly (readonly number[])[]): void {
  const pages = elements(child(root, 'x:pageFields')).map((page) => Number(attribute(page, 'fld')));
  const placeOf: PlaceOf = (field) => {
    const lists = [axes[0]!, axes[1]!, pages], at = lists.findIndex((list) => list.includes(field));
    if (at < 0) return { axis: field === VALUES ? AXES.indexOf('axisValues') : 0, position: 0 };
    return { axis: 1 << at, position: lists[at]!.indexOf(field) };
  };
  for (const format of elements(child(root, 'x:formats'))) {
    const { action, dxfId } = format.attributes, area = child(format, 'x:pivotArea');
    if (!area) continue;
    const look = dxfId === undefined ? undefined : differential(Number(dxfId)), isBlank = action === 'blank';
    const inner = new RecordWriter();
    if (look && !isBlank) inner.record(RECORD.SxDXF, (out) => writeExtended(out, look, color));
    records.record(RECORD.SxFormat, (out) => out.u16(isBlank ? 0 : 1).u16(Math.max(0, inner.out.length - 4)));
    writeArea(records, area, placeOf);
    records.out.bytes(inner.out.done);
  }
}
