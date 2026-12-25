// The records of pivot tables as the elements that SpreadsheetML has for them: see shapes.ts.
import { attribute, child, isElement, xml, type XmlElement } from '../../../core/package/xml.ts';
import type { Reader } from '../../../core/ole/biff/bytes.ts';
import { RECORD, type Records } from '../../../core/ole/biff/records.ts';
import { add, childOf, type Building, type Frame } from '../../biff/fields.ts';
import { ITEMS, VIEW_14 } from '../../biff/pivots.ts';
import type { CellFormat } from '../../model.ts';
import { unescape } from '../../xlsx/fields.ts';
import { readExtended } from '../differential.ts';
import { attempt, type Context } from '../read/context.ts';
import { DATA_FIELD, readArea } from './areas.ts';
import { arranged } from './arrange.ts';
import { FilterReader, isOfData } from './filters.ts';
import {
  BEFORE_12, CALCULATED, COLUMN_CAPTION, DATA, END, FIELD, FIELD_12, FIELD_BEFORE_12, FIELD_BEFORE_97, FIELD_MORE, FIELD_SHOWS,
  HEADER, ID, ITEM, OF_FIELD, OF_VIEW, PAGE, ROW_CAPTION, SORTED_BY, TABLE_STYLE, TAG, VERSION_10, VERSION_12, VIEW, VIEW_9,
  VIEW_MORE, type Field,
} from './shapes.ts';

export interface TableNeeds {
  readonly context: Context;
  readonly fieldsOf: (cache: string) => readonly { readonly name: string }[]; // of the data that a table is of
  readonly differential: (format: CellFormat) => number;       // its place in the list of the workbook
}

// `records` are those of the pivot tables of a sheet and no others.
export function readTables(records: Records, needs: TableNeeds): XmlElement[] {
  const tables: TableReader[] = [];
  while (records.move()) attempt(needs.context, 'A pivot table is damaged', undefined, () => {
    if (records.type === RECORD.SxView) tables.push(new TableReader(records.reader(), needs));
    else tables.at(-1)?.read(records);
  });
  return tables.map((table) => table.finish());
}

const NOT_THERE = 0x7fff, BLANK = 1_048_832; // a cell of a line without an item

class TableReader {
  readonly #root: Building = { name: 'x:pivotTableDefinition', attributes: {}, children: [] };
  readonly #needs: TableNeeds;
  readonly #view: Frame;                   // knows how many there are of everything
  readonly #filters = new FilterReader();
  readonly #fields: Building[] = [];
  readonly #compact = new Set<Building>(); // that it is said of
  #is12 = false;
  #hasMore = false;                        // Excel 95 did not say how page fields are arranged
  #pages = 0;
  #axes = ['x:rowFields', 'x:colFields'];
  #lines = ['x:rowItems', 'x:colItems'];
  #format: Building | undefined;           // that the next area is of
  #more: Building | undefined;             // the field that additions are for
  #additions = 0;                          // how many fields had some

  constructor(reader: Reader, needs: TableNeeds) {
    this.#needs = needs;
    this.#view = this.#fill(this.#root, reader, VIEW);
    this.#axes = this.#axes.filter((name) => this.#view.marks.get(name));
  }

  #fill(element: Building, reader: Reader, fields: readonly Field[]): Frame {
    const frame: Frame = { element, marks: new Map() };
    for (const field of fields) field.read(reader, frame, this.#needs.context);
    return frame;
  }

  #add(list: string, name: string, parent = this.#root): Building { return add(childOf(parent, list), name); }

  readonly #handlers: Readonly<Record<number, (reader: Reader, records: Records) => void>> = {
    [RECORD.Sxvd]: (reader) => {
      const field = this.#add('x:pivotFields', 'x:pivotField');
      this.#fields.push(field);
      this.#fill(field, reader, FIELD);
      Object.assign(field.attributes, FIELD_BEFORE_97);
    },
    [RECORD.SXVI]: (reader) => {
      const field = this.#fields.at(-1);
      if (!field) return;
      const { attributes } = this.#fill(this.#add('x:items', 'x:item', field), reader, ITEM).element;
      if (attributes['t'] !== undefined) delete attributes['x'];
    },
    [RECORD.SXVDEx]: (reader) => {
      const field = this.#fields.at(-1);
      if (!field) return;
      for (const name of Object.keys(FIELD_BEFORE_97)) delete field.attributes[name];
      this.#fill(field, reader, FIELD_MORE);
    },
    [RECORD.SxIvd]: (reader) => {
      const axis = this.#axes.shift();
      while (axis && reader.left >= 2) this.#add(axis, 'x:field').attributes['x'] = String(reader.i16());
    },
    [RECORD.SXPI]: (reader) => {
      while (reader.left >= 6) {
        this.#fill(this.#add('x:pageFields', 'x:pageField'), reader, PAGE).element.attributes['hier'] = '-1';
        this.#pages++;
      }
    },
    [RECORD.SXDI]: (reader) => { this.#fill(this.#add('x:dataFields', 'x:dataField'), reader, DATA); },
    [RECORD.SXLI]: (reader) => {
      const lines = this.#lines.shift();
      if (lines) this.#readLines(reader, lines);
    },
    [RECORD.SXEx]: (reader) => {
      this.#hasMore = true;
      this.#fill(this.#root, reader, VIEW_MORE);
    },
    [RECORD.SxFormat]: (reader) => {
      this.#format = this.#add('x:formats', 'x:format');
      if (!(reader.u16() & 0xf)) this.#format.attributes['action'] = 'blank';
    },
    [RECORD.SxSelect]: () => { this.#format = undefined; },
    [RECORD.SxRule]: (_, records) => {
      const area = readArea(records);
      this.#format?.children.push(area);
    },
    [RECORD.SxDXF]: (reader) => {
      if (this.#format) this.#format.attributes['dxfId'] = String(this.#needs.differential(readExtended(reader)));
    },
    [RECORD.QsiSXTag]: (reader) => {
      if (reader.skip(HEADER).u16()) this.#fill(this.#root, reader, TAG);
    },
    [RECORD.SXViewEx9]: (reader) => {
      const { attributes } = this.#root;
      delete attributes['autoFormatId'];
      this.#fill(this.#root, reader.skip(HEADER), VIEW_9);
    },
    [RECORD.SXAddl]: (reader) => {
      const kind = reader.skip(HEADER).u8(), what = reader.u8();
      if (kind === OF_VIEW) this.#addToView(what, reader);
      else if (kind === OF_FIELD) this.#addToField(what, reader);
      else this.#filters.read(kind, what, reader, this.#needs.context);
    },
  };

  read(records: Records): void { this.#handlers[records.type]?.(records.reader(), records); }

  // Each line has a place for every field of its axis, and says how many of them are as in the line before, and how many
  // there are.
  #readLines(reader: Reader, list: string): void {
    const { marks } = this.#view, places = marks.get(list === 'x:rowItems' ? 'x:rowFields' : 'x:colFields') ?? 0;
    for (let left = marks.get(list) ?? 0; left > 0 && reader.left >= 8 + places * 2; left--) {
      const same = reader.u16(), kind = ITEMS[reader.u16() & 0x7fff], count = reader.u16(), data = (reader.u16() >> 1) & 0xff;
      const line = this.#add(list, 'x:i'), items = Array.from({ length: places }, () => reader.u16());
      if (kind && kind !== 'data') line.attributes['t'] = kind;
      if (same) line.attributes['r'] = String(same);
      if (data) line.attributes['i'] = String(data);
      const own = kind === 'grand' ? items.slice(0, 1).map(() => 0) : items.slice(same, kind === 'blank' ? same + 1 : count);
      for (const item of own) add(line, 'x:x', item ? { v: String(item === NOT_THERE ? BLANK : item) } : {});
    }
  }

  #addToView(what: number, reader: Reader): void {
    for (const [kind, fields] of [VERSION_10, VERSION_12, TABLE_STYLE, ROW_CAPTION, COLUMN_CAPTION]) {
      if (kind === what) this.#fill(this.#root, reader, fields);
    }
    if (what === VERSION_12[0]) this.#is12 = true;
  }

  #addToField(what: number, reader: Reader): void {
    if (what === ID) {
      const frame = this.#fill({ name: '', attributes: {}, children: [] }, reader, COLUMN_CAPTION[1]);
      const fields = this.#needs.fieldsOf(this.#root.attributes['cacheId'] ?? '');
      const name = unescape(frame.element.attributes['colHeaderCaption'] ?? '');
      const at = fields.findIndex((field) => field.name === name), next = this.#additions++;
      this.#more = this.#fields[at < 0 ? next : at]; // the data with the names may be missing
    } else if (what === END) this.#more = undefined;
    else if (this.#more) {
      for (const [kind, fields] of [FIELD_12, FIELD_SHOWS]) if (kind === what) this.#fill(this.#more, reader, fields);
      if (what === FIELD_12[0]) this.#compact.add(this.#more);
    }
  }

  finish(): XmlElement {
    const root = this.#root, { attributes } = root;
    if (!this.#is12) {
      Object.assign(attributes, BEFORE_12);
      const style = { showRowHeaders: '1', showColHeaders: '1', showLastColumn: '1' };
      Object.assign(childOf(root, 'x:pivotTableStyleInfo').attributes, style);
    }
    const filters = this.#filters.finish(), filtered = filters.filter(isOfData).map(({ attributes }) => attributes['fld']);
    for (const [i, field] of this.#fields.entries()) {
      const items = field.children.flatMap((list) => (isElement(list) ? list.children : []));
      if (!this.#compact.has(field)) Object.assign(field.attributes, this.#is12 ? { compact: '0' } : FIELD_BEFORE_12);
      if (filtered.includes(String(i))) field.attributes['measureFilter'] = '1';
      if (field.attributes['axis'] === 'axisPage' && items.some((item) => isElement(item) && item.attributes['h'])) {
        field.attributes['multipleItemSelectionAllowed'] = '1';
      }
      const sorted = field.attributes[SORTED_BY];
      delete field.attributes[SORTED_BY];
      delete field.attributes[CALCULATED];
      if (sorted !== undefined) field.children.push(sortScope(sorted));
    }
    if (this.#pages && !this.#hasMore) {
      Object.assign(childOf(root, 'x:location').attributes, { rowPageCount: String(this.#pages), colPageCount: '1' });
    }
    if (filters.length) childOf(root, 'x:filters').children.push(...filters);
    // Newer versions leave out the row with the caption of the data, which only the place of the data tells
    const columns = child(root, 'x:colFields')?.children.filter(isElement) ?? [];
    const isOnlyData = columns.length === 1 && columns[0]!.attributes['x'] === '-2';
    if (this.#is12 && isOnlyData && attribute(child(root, 'x:location'), 'firstDataRow') === '1') {
      childOf(root, 'x:extLst').children.push(xml('x:ext', { uri: VIEW_14 }, xml('x14:pivotTableDefinition', { hideValuesRow: 1 })));
    }
    return arranged(root);
  }
}

// A field is sorted by its names, or by one of the data fields.
function sortScope(data: string): XmlElement {
  const reference = xml('x:reference', { field: DATA_FIELD, count: 1, selected: 0 }, xml('x:x', { v: data }));
  const place = { dataOnly: 0, outline: 0, fieldPosition: 0 };
  return xml('x:autoSortScope', {}, xml('x:pivotArea', place, xml('x:references', { count: 1 }, reference)));
}
