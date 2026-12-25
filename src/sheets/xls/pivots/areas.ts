// Parts of pivot tables that a format, a sort order or a calculated item is for: an SxRule record with an SxFilt for each
// field and its items, or x:pivotArea.
import { child, elements, xml, type XmlElement } from '../../../core/package/xml.ts';
import { RECORD, type Records, type RecordWriter } from '../../../core/ole/biff/records.ts';
import {
  flags, getAttribute, setAttribute, skip, u8, type BitField, type Building, type FieldOf, type Frame,
} from '../../biff/fields.ts';
import { AXES, HAS_SUBTOTAL, SUBTOTALS } from '../../biff/pivots.ts';
import { parseRange, rangeName } from '../../refs.ts';

export const DATA_FIELD = 4_294_967_294;         // -2: stands for the names of the data
type Field = FieldOf<unknown>;

const NO_FIELD = 0xff;
const FIELD: Field = {
  read(reader, to) {
    const field = reader.u8();
    if (field !== NO_FIELD) setAttribute(to, 'field', String(field === 0xfe ? -2 : field));
  },
  write(out, from) { out.u8(Number(getAttribute(from, 'field') ?? NO_FIELD) & 0xff); },
};
const again = (name: string): BitField => ({
  bits: 1, read() {}, write: (from) => (getAttribute(from, name) === '1' ? 1 : 0),
});
const OFFSET: Field = {
  read(reader, to) {
    if (!to.marks.has('offset')) return;
    const top = reader.u8(), bottom = reader.u8(), left = reader.u8(), right = reader.u8();
    setAttribute(to, 'offset', rangeName({ top, bottom, left, right }));
  },
  write(out, from) {
    const part = parseRange(getAttribute(from, 'offset') ?? '');
    if (part) out.u8(part.top).u8(part.bottom).u8(part.left).u8(part.right);
  },
};
const AREA: readonly Field[] = [
  u8('fieldPosition'), FIELD,
  flags(2, [4, 'axis', AXES], [4, 'type', ['none', 'normal', 'data', 'all', 'origin', 'button', 'topEnd'], 'normal'], '?offset',
    '+dataOnly', 'labelOnly', 'grandRow', 'grandCol', again('grandRow'), 'cacheIndex', again('grandCol')),
  skip(2),
  { read(reader) { reader.skip(2); }, write(out, { element }) { out.u16(elements(child(element, 'x:references')).length); } },
  OFFSET,
];
const REFERENCE: readonly Field[] = [
  { read(reader, to) {
    const value = reader.u32(), field = (value << 6) >> 22;
    setAttribute(to, 'field', String(field < 0 ? DATA_FIELD : field));
    if (!(value & 0x4000000)) setAttribute(to, 'selected', '0');
  }, write() {} },
  flags(2, HAS_SUBTOTAL, 'defaultSubtotal', ...SUBTOTALS, 3), skip(2),
];
const goesOn = (records: Records, type: number): boolean => records.following === type && records.move();
const frameOf = (element: Building): Frame => ({ element, marks: new Map() });

// `records` is on an SxRule, and in the end on the last record that belongs to it.
export function readArea(records: Records): XmlElement {
  const area: Building = { name: 'x:pivotArea', attributes: {}, children: [] }, frame = frameOf(area), reader = records.reader();
  for (const field of AREA) field.read(reader, frame, undefined);
  area.attributes['outline'] ??= '0';
  const references: XmlElement[] = [];
  while (goesOn(records, RECORD.SxFilt)) {
    const reference: Building = { name: 'x:reference', attributes: {}, children: [] }, reader = records.reader();
    for (const field of REFERENCE) field.read(reader, frameOf(reference), undefined);
    if (goesOn(records, RECORD.SxItm)) {
      const items = records.reader();
      while (items.left >= 2) reference.children.push(xml('x:x', { v: items.u16() }));
    }
    const { attributes, children } = reference;
    references.push({ ...reference, attributes: { ...attributes, count: String(children.length) } });
  }
  if (references.length) area.children.push(xml('x:references', { count: references.length }, references));
  return area;
}

// Where a field is in the table: on which axis, as its bit, and there as which one.
export type PlaceOf = (field: number) => { readonly axis: number; readonly position: number };

export function writeArea(records: RecordWriter, area: XmlElement, placeOf: PlaceOf): void {
  records.record(RECORD.SxRule, (out) => { for (const field of AREA) field.write(out, { element: area }, undefined); });
  for (const reference of elements(child(area, 'x:references'), 'x:reference')) {
    const given = Number(reference.attributes['field'] ?? 0), field = given === DATA_FIELD ? -2 : given;
    const { axis, position } = placeOf(field), isSelected = reference.attributes['selected'] !== '0';
    const items = elements(reference, 'x:x').map(({ attributes }) => Number(attributes['v'] ?? 0) || 0);
    records.record(RECORD.SxFilt, (out) => {
      out.u32((axis | ((position & 0x3ff) << 6) | ((field & 0x3ff) << 16) | (isSelected ? 0x4000000 : 0)) >>> 0);
      REFERENCE[1]!.write(out, { element: reference }, undefined);
      out.u16(items.length);
    });
    if (items.length) records.record(RECORD.SxItm, (out) => { for (const item of items) out.u16(item > 0x7fff ? 0x7fff : item); });
  }
}
