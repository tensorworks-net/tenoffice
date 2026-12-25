// The records of pivot tables as lists of fields, for reading and for writing: what each says of the elements that
// SpreadsheetML has for the same.
import { child, elements, type XmlElement } from '../../../core/package/xml.ts';
import type { Reader, Writer } from '../../../core/ole/biff/bytes.ts';
import { writeCharacters, writeLong, type TextFormat } from '../../../core/ole/biff/text.ts';
import {
  bits, custom, f64, flags, getAttribute, i16, i32, setAttribute, skip, u16, u32, u8, word, type BitField, type FieldOf, type Source,
} from '../../biff/fields.ts';
import { AXES, FUNCTIONS, ITEMS, opposite, ownSubtotals, SUBTOTALS, USUAL_SUBTOTAL } from '../../biff/pivots.ts';
import { DATA_AS } from '../../biff/rules.ts';
import { parseRange, rangeName } from '../../refs.ts';
import { escape, isYes, unescape } from '../../xlsx/fields.ts';

export interface Book { readonly text: TextFormat }
export type Field = FieldOf<Book>;

// ---- texts, and how many there are of something ----

// The length of a text stands further in front than the text itself.
const NO_TEXT = 0xffff, LONGEST = 255;
const textAt = (from: Source, name: string): string | undefined => {
  const text = getAttribute(from, name);
  return text === undefined || text === '' ? undefined : unescape(text).slice(0, LONGEST);
};
const length = (name: string): Field => custom(
  (reader, { marks }) => {
    const count = reader.left < 2 ? NO_TEXT : reader.u16(); // Excel 97 does not have all of them
    if (count !== NO_TEXT) marks.set(name, count);
  },
  (out, from) => { out.u16(textAt(from, name)?.length ?? NO_TEXT); },
);
const characters = (name: string): Field => custom(
  (reader, to, { text }) => {
    const count = to.marks.get(name);
    if (count) setAttribute(to, name, escape(text.characters(reader, count)));
  },
  (out, from) => { const text = textAt(from, name); if (text) writeCharacters(out, text); },
);
const long = (name: string): Field => custom(
  (reader, to, { text }) => { const found = text.long(reader); if (found) setAttribute(to, name, escape(found)); },
  (out, from) => { writeLong(out, textAt(from, name) ?? ''); },
);
// In SXAddl records: the length of all of it, for there may be more than one record; here there never is.
export const readAdded = (reader: Reader, { text }: Book): string => text.long(reader.skip(6));
export const writeAdded = (out: Writer, text: string): Writer => writeLong(out.u32(text.length).u16(0), text);
export const added = (name: string): Field => custom(
  (reader, to, book) => { setAttribute(to, name, escape(readAdded(reader, book))); },
  (out, from) => { writeAdded(out, textAt(from, name) ?? ''); },
);

const counted = (path: string): Field => custom(
  (reader, { marks }) => { marks.set(path, reader.u16()); },
  (out, { element }) => { out.u16(elements(child(element, path)).length); },
);

// ---- the table ----

const LOCATION: Field = custom(
  (reader, to) => {
    const top = reader.u16(), bottom = reader.u16(), left = reader.u16(), right = reader.u16();
    const head = reader.u16(), data = reader.u16(), column = reader.u16(), isEmpty = head < top;
    setAttribute(to, 'x:location/ref', rangeName({ top, bottom: Math.max(top, bottom), left, right: Math.max(left, right) }));
    setAttribute(to, 'x:location/firstHeaderRow', String(isEmpty ? 1 : head - top));
    setAttribute(to, 'x:location/firstDataRow', String(isEmpty ? 1 : data - top));
    setAttribute(to, 'x:location/firstDataCol', String(isEmpty ? 1 : column - left));
  },
  (out, from) => {
    const { top, bottom, left, right } = parseRange(getAttribute(from, 'x:location/ref') ?? 'A1')!;
    const from1 = (name: string): number => Number(getAttribute(from, `x:location/${name}`) ?? 1) || 0;
    const isEmpty = !['x:rowFields', 'x:colFields', 'x:dataFields'].some((name) => child(from.element, name));
    out.u16(top).u16(bottom).u16(left).u16(right).u16(isEmpty ? 1 : top + from1('firstHeaderRow'))
      .u16(isEmpty ? 1 : top + from1('firstDataRow')).u16(isEmpty ? 1 : left + from1('firstDataCol'));
  },
);

// SxView. `cacheId` is the place of the cache in the workbook.
export const VIEW: readonly Field[] = [
  LOCATION, i16('cacheId'), skip(2), word('u16', 'dataOnRows', [undefined, '1', '0'], '0'), i16('dataPosition', { none: -1 }),
  ...['x:pivotFields', 'x:rowFields', 'x:colFields', 'x:pageFields', 'x:dataFields', 'x:rowItems', 'x:colItems'].map(counted),
  flags(2, '+rowGrandTotals', '+colGrandTotals', '!', 'useAutoFormatting', 'applyNumberFormats', 'applyFontFormats',
    'applyAlignmentFormats', 'applyBorderFormats', 'applyPatternFormats', 'applyWidthHeightFormats', 6),
  u16('autoFormatId', { usual: 1 }), length('name'), length('dataCaption'), characters('name'), characters('dataCaption'),
];

// Sxvd, and what SXVDEx says more.
export const FIELD: readonly Field[] = [
  flags(2, [3, 'axis', AXES], 'dataField', 12),
  custom((reader) => { reader.skip(2); }, (out, from) => {
    out.u16(SUBTOTALS.filter((name) => isYes(getAttribute(from, name))).length + USUAL_SUBTOTAL.write(from));
  }),
  flags(2, USUAL_SUBTOTAL, ...SUBTOTALS, 4), ownSubtotals, counted('x:items'), length('name'), characters('name'),
];
const IS_CALCULATED: BitField = {          // by the cache; whoever writes puts it there
  bits: 1, read() {}, write: ({ element }) => (isYes(element.attributes[CALCULATED]) ? 1 : 0),
};
export const CALCULATED = 'isCalculated', SORTED_BY = 'sortedBy'; // no attributes of SpreadsheetML
export const FIELD_MORE: readonly Field[] = [
  flags(3, '+showAll', '+dragToRow', '+dragToCol', '+dragToPage', '+dragOff', '-dragToData', 1, 'serverField', 1,
    [2, 'sortType', ['manual', 'descending', undefined, 'ascending']], 'autoShow', '+topAutoShow', IS_CALCULATED,
    'insertPageBreak', 'hideNewItems', 5, '+outline', 'insertBlankRow', '+subtotalTop'),
  u8('itemPageCount', { usual: 10 }), i16(SORTED_BY, { none: -1 }), i16('rankBy', { none: -1 }), u16('numFmtId', { usual: 0 }),
  length('subtotalCaption'), skip(8), characters('subtotalCaption'),
];

// SXVI
export const ITEM: readonly Field[] = [
  word('u16', 't', ITEMS, 'data'), flags(2, 'h', '-sd', 1, 'f', 'm', 11), i16('x', { none: -1 }), length('n'), characters('n'),
];

// SXPI: one after the other.
export const PAGE: readonly Field[] = [i16('fld'), i16('item', { none: 0x7ffd }), skip(2, 0xff)];

// SXDI. The item to compare with can be the one before or behind.
const NEIGHBORS: Readonly<Record<number, number>> = { 0x7ffb: 1048828, 0x7ffc: 1048829 };
export const DATA: readonly Field[] = [
  u16('fld'), word('u16', 'subtotal', FUNCTIONS, 'sum'), word('u16', 'showDataAs', DATA_AS.slice(0, 9), 'normal'), i16('baseField'),
  custom(
    (reader, to) => { const item = reader.u16(); setAttribute(to, 'baseItem', String(NEIGHBORS[item] ?? item)); },
    (out, from) => {
      const item = Number(getAttribute(from, 'baseItem') ?? 0) || 0;
      const neighbor = Object.keys(NEIGHBORS).find((one) => NEIGHBORS[Number(one)] === item);
      out.u16(neighbor ? Number(neighbor) : item > 0x7fff ? 0 : item);
    },
  ),
  u16('numFmtId', { usual: 0 }), length('name'), characters('name'),
];

// SXEx
const CAPTIONS = ['errorCaption', 'missingCaption', 'tag', 'pageStyle', 'pivotTableStyle', 'vacatedStyle'] as const;
export const VIEW_MORE: readonly Field[] = [
  counted('x:formats'), ...CAPTIONS.slice(0, 3).map(length), skip(2),
  u16('x:location/rowPageCount', { usual: 0 }), u16('x:location/colPageCount', { usual: 0 }),
  flags(2, 'pageOverThenDown', bits(8, 'pageWrap', 0), 7),
  flags(2, '+enableWizard', '+enableDrill', '+enableFieldProperties', '+preserveFormatting', 'mergeItem', 'showError',
    '+showMissing', 'subtotalHiddenItems', 8),
  ...CAPTIONS.slice(3).map(length), ...CAPTIONS.map(characters),
];

// Later versions put a header of their own in front of what they add: the number of the record again, and flags.
export const HEADER = 4;

// QsiSXTag, behind its header and what says that it is of a pivot table. Whether it can be refreshed is said there as well:
// tables that Excel 2007 or later made are for older versions out of date and not to be refreshed.
const LATER = 3;                           // version numbers from Excel 2007 on
export const isLater = ({ attributes }: XmlElement): boolean => Number(attributes['createdVersion'] ?? 0) >= LATER;
const REFRESH: BitField = { bits: 16, read() {}, write: ({ element }) => (isLater(element) ? 2 : 1) };
export const TAG: readonly Field[] = [
  flags(2, REFRESH),
  flags(4, '-showDropZones', 'asteriskTotals', 1, 'showEmptyRow', 'showEmptyCol', 27), u8('updatedVersion', { usual: 0 }),
  u8('minRefreshableVersion', { usual: 0 }), skip(1, 0x10), skip(1), long('name'), skip(2),
];

// SXViewEx9
const IS_OUTLINE: BitField = {
  bits: 1, read() {},
  write: ({ element }) =>
    (elements(child(element, 'x:pivotFields')).some(({ attributes: { outline, axis } }) => axis && outline !== '0') ? 1 : 0),
};
export const VIEW_9: readonly Field[] = [
  skip(4), flags(4, 1, 'fieldPrintTitles', IS_OUTLINE, 2, 'itemPrintTitles', 26), custom(
    (reader, to) => { const format = reader.u16(); if (format !== 1) setAttribute(to, 'autoFormatId', String(format)); },
    (out, from) => { out.u16(Number(getAttribute(from, 'autoFormatId') ?? 1) || 0); },
  ), long('grandTotalCaption'),
];

// ---- SXAddl ----

// By the class and the kind of the record, which are behind the header. Those of a class are between one that says what
// they are of and one that ends them.
export const [OF_VIEW, OF_FIELD, OF_CACHE, OF_FILTERS, OF_FILTER] = [0x00, 0x17, 0x03, 0x1c, 0x1d];
const UNSET = 0xff;                        // of a version
export const ID = 0x00, UNTIL = 0x01, END = 0xff;
export type Addition = readonly [kind: number, fields: readonly Field[]];

export const VERSION_10: Addition = [0x02, [
  u8('createdVersion', { usual: 0 }),
  flags(1, '+showItems', 'editData', 'disableFieldList', 1, '-showCalcMbrs', '-visualTotals', '+showMultipleLabel', 1),
  flags(2, '-showDataDropDown', 15), skip(2),
]];
export const VERSION_12: Addition = [0x19, [
  flags(4, '+compact', 'outline', 'outlineData', '+compactData', opposite('gridDropZones'), 'published', '-immersive',
    '-multipleFieldFilters', 'fieldListSortAscending', 1, '-customListSort', 9, '-showDrill', 'printDrill',
    '+showMemberPropertyTips', '-showDataTips', bits(7, 'indent', 1), '-showHeaders'), skip(2),
]];
// How tables look and behave that were made before there was a choice, in Excel 2003 and older.
export const BEFORE_12 = { compact: '0', compactData: '0', gridDropZones: '1', indent: '0', showMemberPropertyTips: '0' };
export const FIELD_BEFORE_97 = { showAll: '0', outline: '0', subtotalTop: '0' };
export const FIELD_BEFORE_12 = { compact: '0', includeNewItemsInFilter: '1' };
const STYLE = 'x:pivotTableStyleInfo';
export const TABLE_STYLE: Addition = [0x1e, [
  skip(6), flags(2, 1, ...['LastColumn', 'RowStripes', 'ColStripes', 'RowHeaders', 'ColHeaders'].map((name) => `${STYLE}/show${name}`), 10),
  custom(
    (reader, to) => { const name = reader.utf16(reader.u16()); if (name) setAttribute(to, `${STYLE}/name`, escape(name)); },
    (out, from) => { const name = textAt(from, `${STYLE}/name`) ?? ''; out.u16(name.length).utf16(name); },
  ),
]];
export const ROW_CAPTION: Addition = [0x21, [added('rowHeaderCaption')]], COLUMN_CAPTION: Addition = [0x22, [added('colHeaderCaption')]];

export const FIELD_12: Addition = [0x19, [
  flags(4, 1, 'hiddenLevel', 1, '+compact', 'nonAutoSortDefault', opposite('includeNewItemsInFilter'), 26), skip(2),
]];
export const FIELD_SHOWS: Addition = [0x37, [u32('itemPageCount', { usual: 10 }), skip(2)]];

export const CACHE_10: Addition = [0x02, [
  skip(6), i32('missingItemsLimit', { none: -1 }), u8('refreshedVersion', { usual: 0, none: UNSET }),
  u8('minRefreshableVersion', { usual: 0, none: UNSET }), f64('refreshedDate', { usual: 0 }), skip(2),
]];
export const CACHE_VERSION: Addition = [0x18, [u8('createdVersion', { usual: 0 }), skip(5)]];
export const CACHE_12: Addition = [0x41, [flags(4, 1, 'supportAdvancedDrill', 'supportSubquery', 29), skip(2)]];
export const CACHE_STATE: Addition = [0x34, [flags(4, '+enableRefresh', 'invalid', 30), skip(2)]];

// ---- the data ----

export const STORAGE = { 5: '_SX_DB', 8: '_SX_DB_CUR' } as const; // where the streams of the data are
export const streamName = (number: number): string => number.toString(16).toUpperCase().padStart(4, '0');

// SXDB
export const STREAM = 'stream';            // no attribute of SpreadsheetML: the number of the stream
export const SOURCE_FIELDS = 'source fields';
const SOURCES: readonly (string | undefined)[] = [undefined, 'worksheet', 'external', undefined, 'consolidation'];
const fieldsOf = ({ element }: Source): readonly XmlElement[] => elements(child(element, 'x:cacheFields'), 'x:cacheField');
export const isSource = ({ attributes }: XmlElement): boolean => attributes['databaseField'] !== '0';
export const CACHE: readonly Field[] = [
  u32('recordCount', { usual: 0 }), u16(STREAM), flags(2, '+saveData', 'invalid', 'refreshOnLoad', 'optimizeMemory', 'backgroundQuery',
    '+enableRefresh', 10),
  custom((reader) => { reader.skip(2); }, (out) => { out.u16(0x1fff); }), // records in a block, whatever that is
  custom(
    (reader, { marks }) => { marks.set(SOURCE_FIELDS, reader.u16()); },
    (out, from) => { out.u16(fieldsOf(from).filter(isSource).length); },
  ),
  custom((reader) => { reader.skip(2); }, (out, from) => { out.u16(fieldsOf(from).length); }),
  skip(2), word('u16', 'x:cacheSource/type', SOURCES, 'worksheet'), length('refreshedBy'), characters('refreshedBy'),
];
// SXDBEx
export const CACHE_MORE: readonly Field[] = [
  f64('refreshedDate', { usual: 0 }), custom(
    (reader) => { reader.skip(4); },
    (out, { element }) => { out.u32(elements(child(element, 'x:calculatedItems')).length); },
  ),
];
