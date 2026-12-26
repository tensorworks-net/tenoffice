// Which items of a pivot table are shown, by their names, dates or numbers: x:filter elements, or SXAddl records of a class
// for all of them and one for each.
import { entryOf } from '../../../core/entries.ts';
import { child, elements, isElement, xml, type XmlElement } from '../../../core/package/xml.ts';
import type { Reader, Writer } from '../../../core/ole/biff/bytes.ts';
import { getAttribute, i32, NONE, skip, u32, word, type Building } from '../../biff/fields.ts';
import { DYNAMIC_FILTERS, FILTER_COMPARISONS, PIVOT_FILTERS } from '../../biff/rules.ts';
import { escape, isYes } from '../../xlsx/fields.ts';
import { added, END, ID, OF_FILTER, OF_FILTERS, readAdded, writeAdded, type Book, type Field } from './shapes.ts';

const TOP = 3, NUMBER = 4, TEXT = 6;
const WHOLE = 1;                           // compared as it is, without wildcards
const JOINS = [undefined, true, false];    // whether both must be true
export const isOfData = ({ attributes }: XmlElement): boolean => /^(?:count|percent|sum|value)/.test(attributes['type'] ?? '');
const DATES: Readonly<Record<string, number>> = {
  dateEqual: 4, dateOlderThan: 5, dateNewerThan: 6, dateBetween: 7, dateNotEqual: 40, dateOlderThanOrEqual: 41,
  dateNewerThanOrEqual: 42, dateNotBetween: 43,
};

const MAIN = 0x38, CRITERIA = 0x3c, VALUES = [0x3d, 0x3e];
const FIELDS: readonly Field[] = [
  skip(6), u32('fld'), u32('mpFld', { none: NONE }), word('u32', 'type', PIVOT_FILTERS), i32('evalOrder', { usual: 0 }),
  {                                        // the numbers of filters by names mean nothing, and Excel does not open an .xlsx that has them there
    read(reader, to) {
      const data = reader.u32(), hierarchy = reader.u32();
      if (!isOfData(to.element)) return;
      to.element.attributes['iMeasureFld'] = String(data);
      if (hierarchy !== NONE) to.element.attributes['iMeasureHier'] = String(hierarchy);
    },
    write(out, from) {
      const isBySum = isOfData(from.element);
      out.u32(Number(getAttribute(from, 'iMeasureFld') ?? 0) || 0).u32(isBySum ? Number(getAttribute(from, 'iMeasureHier') ?? NONE) : 0);
    },
  },
];
const TEXTS: readonly (readonly [what: number, name: string, field: Field])[] =
  ([[0x2f, 'name'], [0x39, 'description'], [0x3a, 'stringValue1'], [0x3b, 'stringValue2']] as const)
    .map(([what, name]) => [what, name, added(name)]);

interface Condition { readonly operator: string; readonly value?: string; readonly isWhole?: boolean }

export class FilterReader {
  readonly #filters: Building[] = [];
  #conditions: Condition[] = [];
  #isAnd = false;

  read(kind: number, what: number, reader: Reader, book: Book): void {
    if (kind !== OF_FILTER) return;
    if (what === ID) {
      this.#filters.push({ name: 'x:filter', attributes: { fld: '0', id: String(reader.u32()) }, children: [] });
      this.#conditions = [];
    }
    const filter = this.#filters.at(-1);
    if (!filter) return;
    const frame = { element: filter, marks: new Map<string, number>() };
    if (what === MAIN) for (const field of FIELDS) field.read(reader, frame, book);
    TEXTS.find(([one]) => one === what)?.[2].read(reader, frame, book);
    if (what === CRITERIA) this.#readCriteria(reader.skip(6), filter);
    const at = VALUES.indexOf(what), condition = this.#conditions[at];
    if (condition) this.#conditions[at] = { ...condition, value: readAdded(reader, book) };
    if (what === END && this.#conditions.length) filter.children.push(columnOf(filter, customFilters(this.#conditions, this.#isAnd)));
  }

  #readCriteria(reader: Reader, filter: Building): void {
    const type = reader.u32(), count = reader.u32(), dynamic = DYNAMIC_FILTERS[type];
    if (type === TOP) {
      const percent = reader.u32() === 2, top = (reader.u16() & 1) !== 0, value = reader.f64();
      filter.children.push(columnOf(filter, xml('x:top10', {
        ...(!top && { top }), ...(percent && { percent }), val: value, filterVal: value,
      })));
    } else if (dynamic !== undefined) filter.children.push(columnOf(filter, xml('x:dynamicFilter', { type: dynamic })));
    else {
      this.#conditions = [readCondition(reader), readCondition(reader)].slice(0, count);
      this.#isAnd = JOINS[reader.u32()] === true;
    }
  }

  finish(): readonly XmlElement[] { return this.#filters; }
}

const columnOf = ({ attributes }: Building, what: XmlElement): XmlElement =>
  xml('x:autoFilter', { ref: 'A1' }, xml('x:filterColumn', { colId: attributes['fld'] ?? '0' }, what));

function readCondition(reader: Reader): Condition {
  const type = reader.u8(), operator = FILTER_COMPARISONS[reader.u8()] ?? 'equal', value = reader.sub(8);
  if (type === NUMBER) return { operator, value: String(value.f64()) };
  return type === TEXT ? { operator, isWhole: value.u8() === WHOLE } : { operator };
}

const isPlain = ({ operator, isWhole }: Condition): boolean => operator === 'equal' && isWhole === true;
const customFilters = (conditions: readonly Condition[], and: boolean): XmlElement =>
  (conditions.every(isPlain) ? xml('x:filters', {}, conditions.map(({ value = '' }) => xml('x:filter', { val: escape(value) })))
    : xml('x:customFilters', and ? { and } : {}, conditions.map(({ operator, value = '' }) =>
      xml('x:customFilter', { ...(operator !== 'equal' && { operator }), val: escape(value) }))));

// ---- writing ----

// Puts an SXAddl record.
export type Put = (kind: number, what: number, write?: (out: Writer) => void) => void;

export function writeFilters(put: Put, root: XmlElement, book: Book): void {
  const filters = elements(child(root, 'x:filters'), 'x:filter');
  if (!filters.length) return;
  put(OF_FILTERS, ID, (out) => out.u32(filters.length).u16(0));
  filters.forEach((element, i) => {
    const from = { element }, { attributes } = element, id = Number(attributes['id'] ?? i + 1) || 0;
    put(OF_FILTER, ID, (out) => out.u32(id).u16(0));
    put(OF_FILTER, MAIN, (out) => { for (const field of FIELDS) field.write(out, from, book); });
    for (const [what, name, field] of TEXTS) if (entryOf(attributes, name)) put(OF_FILTER, what, (out) => field.write(out, from, book));
    writeCriteria(put, element);
    put(OF_FILTER, END);
  });
  put(OF_FILTERS, END);
}

function writeCriteria(put: Put, element: XmlElement): void {
  const what = child(element, 'x:autoFilter', 'x:filterColumn')?.children.find(isElement);
  const { attributes = {}, name = '' } = what ?? {};
  const own = elements(what), kind = element.attributes['type'] ?? '';
  if (name === 'x:top10') {
    return put(OF_FILTER, CRITERIA, (out) => out.zeros(6).u32(TOP).u32(1).u32(isYes(attributes['percent']) ? 2 : 1)
      .u16(attributes['top'] === '0' ? 0 : 1).f64(Number(attributes['val'] ?? 10) || 0).zeros(14));
  }
  const dynamic = name === 'x:dynamicFilter'
    ? Object.keys(DYNAMIC_FILTERS).find((key) => DYNAMIC_FILTERS[Number(key)] === attributes['type']) : undefined;
  const conditions = own.slice(0, 2).map(({ attributes: { operator = 'equal', val = '' } }) => {
    const isNumber = !kind.startsWith('caption') && val !== '' && Number.isFinite(Number(val));
    return { operator, val, isNumber };
  });
  put(OF_FILTER, CRITERIA, (out) => {
    out.zeros(6).u32(Number(dynamic ?? entryOf(DATES, kind) ?? 0)).u32(conditions.length);
    for (let i = 0; i < 2; i++) {
      const condition = conditions[i];
      if (!condition) { out.zeros(10); continue; }
      out.u8(condition.isNumber ? NUMBER : TEXT).u8(Math.max(1, FILTER_COMPARISONS.findIndex((one) => one === condition.operator)));
      if (condition.isNumber) out.f64(Number(condition.val));
      else out.u8(name === 'x:filters' ? WHOLE : 0).zeros(7);
    }
    out.u32(conditions.length < 2 ? 0 : isYes(attributes['and']) ? 1 : 2).u32(0);
  });
  conditions.forEach(({ val, isNumber }, i) => { if (!isNumber) put(OF_FILTER, VALUES[i]!, (out) => writeAdded(out, val)); });
}
