// The data that pivot tables are of, as the elements that SpreadsheetML has for it: x:pivotCacheDefinition, and
// x:pivotCacheRecords as text. What it is of is in the stream of the workbook, and the data in a stream of its own.
import { setEntries } from '../../../core/entries.ts';
import { attribute, child, elements, xml, type XmlElement } from '../../../core/package/xml.ts';
import type { Reader } from '../../../core/ole/biff/bytes.ts';
import { RECORD, Records } from '../../../core/ole/biff/records.ts';
import { add, childOf, type Building, type Frame } from '../../biff/fields.ts';
import { GROUPS } from '../../biff/pivots.ts';
import { NAMES, withNames } from '../../biff/pivot-names.ts';
import { rangeName } from '../../refs.ts';
import { escape } from '../../xlsx/fields.ts';
import { BUILTIN_NAMES } from '../names.ts';
import { readPath } from '../paths.ts';
import { attempt, type Context } from '../read/context.ts';
import { LinkReader } from '../read/links.ts';
import { readArea } from './areas.ts';
import { arranged } from './arrange.ts';
import { RowReader, type Column } from './rows.ts';
import {
  CACHE, CACHE_10, CACHE_12, CACHE_MORE, CACHE_STATE, CACHE_VERSION, HEADER, OF_CACHE, SOURCE_FIELDS, STREAM,
  type Field,
} from './shapes.ts';
import { Kinds, VALUE_OF } from './values.ts';

export interface FoundCache {
  readonly root: XmlElement;
  readonly records?: string;
  readonly isOfSheet: boolean;             // and so all is known of where the data is
}
// The stream of the compound file with this number.
export type StreamOf = (number: number) => Uint8Array | undefined;

// `records` are those of the workbook that have to do with it and no others.
export function readCaches(records: Records, streamOf: StreamOf, context: Context): FoundCache[] {
  const caches: CacheReader[] = [];
  while (records.move()) attempt(context, 'The source of a pivot table is damaged', undefined, () => {
    const reader = records.reader();
    if (records.type !== RECORD.SXStreamID) return caches.at(-1)?.readSource(records.type, reader);
    const cache = new CacheReader(context), data = streamOf(reader.u16());
    caches.push(cache);
    if (data) cache.readData(new Records(data));
  });
  return caches.map((cache) => cache.finish());
}

// It can hold nothing but functions, numbers and the names of fields and items.
function readFormula(reader: Reader, context: Context): string {
  const size = reader.u16(), links = new LinkReader(context, []);
  return links.formula(reader.skip(2), size, links.links(-1));
}

const SOURCES: Readonly<Record<number, string>> = { 0x01: 'worksheet', 0x02: 'external', 0x04: 'consolidation', 0x10: 'scenario' };
const ALL_LISTED = 1, HAS_PARENT = 8, IS_WIDE = 0x200, HAS_OTHERS = 0x400, IS_SERVER = 0x2000, IS_CALCULATED = 0x8000;

interface CacheField extends Column {
  readonly element: Building;
  readonly isSource: boolean;
  readonly hasOthers: boolean;             // than dates
  groups: number;                          // how many are still to come: names of groups, limits, items
  limits: number;
  items: number;
}

class CacheReader {
  readonly #context: Context;
  readonly #root: Building = { name: 'x:pivotCacheDefinition', attributes: {}, children: [] };
  readonly #source = add(this.#root, 'x:cacheSource');
  readonly #fields: CacheField[] = [];
  readonly #marks: Frame['marks'] = new Map();
  #rows: RowReader | undefined;            // once the fields are done
  #calculated: Building | undefined;       // whose formula is being read

  constructor(context: Context) { this.#context = context; }

  #fill(reader: Reader, fields: readonly Field[]): void {
    const frame: Frame = { element: this.#root, marks: this.#marks };
    for (const field of fields) field.read(reader, frame, this.#context);
  }

  // ---- in the workbook ----

  readSource(type: number, reader: Reader): void {
    const { text, biff } = this.#context, attributes = this.#source.attributes;
    const sized = (): string => (biff < 8 ? text.short(reader) : text.long(reader));
    const place = (own: Record<string, string>): void => {
      if (this.#source.children.length) return;
      const path = reader.left > 1 ? sized() : '', from = sheetOf(path);
      add(this.#source, 'x:worksheetSource', { ...own, ...from });
    };
    if (type === RECORD.SXVS) attributes['type'] = SOURCES[reader.u16()] ?? 'worksheet';
    else if (type === RECORD.DConRef) {
      const top = reader.u16(), bottom = reader.u16(), left = reader.u8(), right = reader.u8();
      place({ ref: rangeName({ top, bottom, left, right }) });
    } else if (type === RECORD.DConName) place({ name: escape(sized()) });
    else if (type === RECORD.DConBin) {
      const name = BUILTIN_NAMES[reader.u8()] ?? '';
      reader.skip(3);
      place({ name: `_xlnm.${name}` });
    } else if (type === RECORD.SXAddl) {
      const kind = reader.skip(HEADER).u8(), what = reader.u8();
      if (kind !== OF_CACHE) return;
      for (const [one, fields] of [CACHE_10, CACHE_VERSION, CACHE_12]) if (one === what) this.#fill(reader, fields);
      if (what === CACHE_STATE[0]) {
        for (const name of ['enableRefresh', 'invalid']) delete this.#root.attributes[name];
        this.#fill(reader, CACHE_STATE[1]);
      }
    }
  }

  // ---- in the stream of its own ----

  readData(records: Records): void {
    while (records.move() && records.type !== RECORD.EOF) {
      const { type } = records, value = VALUE_OF.get(type);
      const isRead = attempt(this.#context, 'The data of a pivot table is damaged', undefined, () => {
        if (value) this.#readValue(value.name, value.read(records.reader(), this.#context), type);
        else if (type === RECORD.SXDBB) this.#startRows().places(records.reader());
        else this.#readOther(records);
        return true;
      });
      if (!isRead && this.#rows) return; // what follows would come into the wrong fields
    }
  }

  #readOther(records: Records): void {
    const { type } = records, field = this.#fields.at(-1);
    if (type === RECORD.SxRule) return void this.#calculated?.children.push(readArea(records));
    const reader = records.reader();
    if (type === RECORD.SXDB) this.#fill(reader, CACHE);
    else if (type === RECORD.SXDBEx) this.#fill(reader, CACHE_MORE);
    else if (type === RECORD.SXFDB) this.#readField(reader);
    else if (type === RECORD.SXFDBType) {
      const sql = reader.u16();
      if (field && sql) field.element.attributes['sqlType'] = String(sql);
    } else if (type === RECORD.SxFmla) {
      this.#calculated = field?.element ?? add(childOf(this.#root, 'x:calculatedItems'), 'x:calculatedItem');
      this.#calculated.attributes['formula'] = escape(readFormula(reader, this.#context));
      this.#calculated.children.unshift({ name: NAMES, attributes: {}, children: [] });
    } else if (type === RECORD.SXFormula) {
      const at = reader.skip(2).i16();
      if (at >= 0 && this.#calculated) this.#calculated.attributes['field'] = String(at);
    } else if (type === RECORD.SxName) {
      const isMissing = (reader.u16() & 2) !== 0;
      const at = reader.i16();
      if (!this.#calculated) return;
      add(childOf(this.#calculated, NAMES), 'name', { field: String(at), ...(isMissing && { isMissing: '1' }) });
    } else if (type === RECORD.SXPair) {
      const name = this.#calculated && childOf(this.#calculated, NAMES).children.at(-1) as Building | undefined;
      const at = reader.u16(), item = reader.i16(), flags = reader.skip(2).u16();
      if (name) {
        add(childOf(name, 'pairs'), 'pair', {
          field: String(at), item: String(item), ...(flags & 8 && { isPosition: '1' }), ...(flags & 16 && { isRelative: '1' }),
        });
      }
    } else if (type === RECORD.SXRng && field) {
      const flags = reader.u16(), by = GROUPS[(flags >> 2) & 7] ?? 'range';
      field.limits = 3;
      childOf(field.element, 'x:fieldGroup').children.unshift({
        name: 'x:rangePr', children: [], attributes: {
          ...(!(flags & 1) && { autoStart: '0' }), ...(!(flags & 2) && { autoEnd: '0' }), ...(by !== 'range' && { groupBy: by }),
        },
      });
    } else if (type === RECORD.SxIsxoper && field) {
      const list: XmlElement[] = [];
      while (reader.left >= 2) list.push(xml('x:x', { v: reader.u16() }));
      childOf(field.element, 'x:fieldGroup').children.unshift(xml('x:discretePr', { count: list.length }, list));
    }
  }

  #readField(reader: Reader): void {
    const flags = reader.u16(), parent = reader.u16(), base = reader.u16(), groups = reader.skip(2).u16();
    reader.skip(2);
    const items = reader.u16(), at = this.#fields.length, name = this.#context.text.long(reader);
    const isCalculated = (flags & IS_CALCULATED) !== 0;
    const isSource = at < (this.#marks.get(SOURCE_FIELDS) ?? 0) && !isCalculated;
    const element = add(childOf(this.#root, 'x:cacheFields'), 'x:cacheField', {
      name: escape(name), ...(!isSource && { databaseField: '0' }), ...(flags & IS_SERVER && { serverField: '1' }),
    });
    if (isSource) add(element, 'x:sharedItems');
    if (flags & HAS_PARENT || groups) {
      add(element, 'x:fieldGroup', {
        ...(flags & HAS_PARENT && { par: String(parent) }), ...(groups && { base: String(isSource ? at : base) }),
      });
    }
    this.#fields.push({
      element, isListed: (flags & ALL_LISTED) !== 0, isWide: (flags & IS_WIDE) !== 0, hasOthers: (flags & HAS_OTHERS) !== 0,
      isSource, kinds: new Kinds(), groups, limits: 0, items,
    });
  }

  #readValue(name: string, value: string | undefined, type: number): void {
    const field = this.#fields.at(-1);
    if (!field) return;
    const attributes: Record<string, string> = value === undefined ? {} : { v: value };
    if (field.groups > 0) {
      field.groups--;
      add(childOf(childOf(field.element, 'x:fieldGroup'), 'x:groupItems'), name, attributes);
    } else if (field.limits > 0) {
      const range = childOf(childOf(field.element, 'x:fieldGroup'), 'x:rangePr'), at = 3 - field.limits--;
      if (at === 2) {
        if (value !== '1') range.attributes['groupInterval'] = value ?? '1';
      } else range.attributes[`${at ? 'end' : 'start'}${type === RECORD.SXDtr ? 'Date' : 'Num'}`] = value ?? '0';
    } else if (field.items > 0) {
      field.items--;
      field.kinds.add(name, value);
      add(childOf(field.element, 'x:sharedItems'), name, attributes);
    } else this.#startRows().value(name, value);
  }

  #startRows(): RowReader { return (this.#rows ??= new RowReader(this.#fields.filter(({ isSource }) => isSource))); }

  finish(): FoundCache {
    const { attributes } = this.#root, records = this.#rows?.finish();
    delete attributes[STREAM];
    attributes['createdVersion'] ??= '1';
    this.#source.attributes['type'] ??= 'worksheet';
    // Which items are calculated is said at their formulas
    for (const item of elements(child(this.#root, 'x:calculatedItems'))) {
      const place = child(item, 'x:pivotArea', 'x:references', 'x:reference');
      const field = this.#fields[Number(attribute(place, 'field'))], at = Number(attribute(child(place, 'x:x'), 'v'));
      const found = field && childOf(field.element, 'x:sharedItems').children[at] as Building | undefined;
      if (found) found.attributes['f'] = '1';
    }
    for (const { element, kinds, isSource, hasOthers } of this.#fields) {
      element.attributes['numFmtId'] = String(kinds.numberFormat);
      if (!isSource) continue;
      const { attributes: shared } = childOf(element, 'x:sharedItems');
      setEntries(shared, kinds.attributes);
      if (hasOthers) delete shared['containsNonDate']; // Excel 2003 counts blanks among them
    }
    return {
      root: arranged(withNames(this.#root)), isOfSheet: child(this.#source, 'x:worksheetSource') !== undefined,
      ...(records !== undefined && { records }),
    };
  }
}

// In this workbook or in another, or not said, for a name of the workbook.
const OWN_SHEET = '\x02';
function sheetOf(path: string): Record<string, string> {
  if (!path || path.startsWith(OWN_SHEET)) return path ? { sheet: escape(path.slice(1)) } : {};
  const { target, sheet } = readPath(path);
  return { ...(sheet && { sheet: escape(sheet) }), 'r:id': `externalLinkPath||${target}` };
}
