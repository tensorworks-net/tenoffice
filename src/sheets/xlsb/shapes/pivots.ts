// The records of pivot tables, and of the caches with their data. The data itself is in pivot-records.ts.
import { DATA_AS, PIVOT_FILTERS } from '../../biff/rules.ts';
import { fromSerial, timeOf, toSerial } from '../../formula/dates.ts';
import { elements } from '../../../core/package/xml.ts';
import { errorCode, errorName } from '../../../core/ole/biff/values.ts';
import type { Reader, Writer } from '../../../core/ole/biff/bytes.ts';
import { escape, isYes, unescape } from '../../xlsx/fields.ts';
import {
  add, bits, count, custom, f64, flags, getAttribute, i32, ifAny, NONE, nullable, range, readText, readParsed, setAttribute, skip,
  text, u16, u32, u8, word, writeParsed, writeText, yes,
  type BitField, type Book, type Field, type Source,
} from '../fields.ts';
import { many, more, one, type Shape } from '../tree.ts';
import { styleChoice } from './tables.ts';

const list = (record: number, end: number, name: string, item: string): Shape => many(record, end, name, [count(item)]);
const maybe = (...names: readonly string[]): readonly Field[] => names.map((name) => ifAny(name, text(name)));

// ---- dates ----

const two = (value: number): string => String(value).padStart(2, '0');
const dateText = (year: number, month: number, day: number, hour: number, minute: number, second: number): string =>
  `${String(year).padStart(4, '0')}-${two(month)}-${two(day)}T${two(hour)}:${two(minute)}:${two(second)}`;

export const readDate = (reader: Reader): string =>
  dateText(reader.u16(), reader.u16(), reader.u8(), reader.u8(), reader.u8(), reader.u8());
export function writeDate(out: Writer, value: string): Writer {
  const [year = 1900, month = 1, day = 1, hour = 0, minute = 0, second = 0] = value.split(/\D+/).map(Number);
  return out.u16(year).u16(month).u8(day).u8(hour).u8(minute).u8(second);
}

function serialText(serial: number, date1904: boolean): string {
  const { year, month, day } = fromSerial(serial, date1904), { hour, minute, second } = timeOf(serial);
  return dateText(year, month, day, hour, minute, second);
}
function serialOf(value: string, date1904: boolean): number {
  const [year = 1900, month = 1, day = 1, hour = 0, minute = 0, second = 0] = value.split(/\D+/).map(Number);
  return toSerial(year, month, day, date1904) + (hour * 3600 + minute * 60 + second) / 86_400;
}

// Two numbers that are dates if the element says so; it has attributes of other names for them then.
const limits = (
  numbers: readonly [string, string], dates: readonly [string, string], areDates: (from: Source) => boolean,
): Field => custom(
  (reader, to, { date1904 }) => numbers.forEach((name, i) => {
    const value = reader.f64();
    if (areDates(to)) setAttribute(to, dates[i]!, serialText(value, date1904));
    else setAttribute(to, name, String(value));
  }),
  (out, from, { date1904 }) => numbers.forEach((name, i) => {
    const date = getAttribute(from, dates[i]!);
    out.f64(date === undefined ? Number(getAttribute(from, name) ?? 0) || 0 : serialOf(date, date1904));
  }),
);

// ---- the table ----

const FUNCTIONS = ['sum', 'count', 'average', 'max', 'min', 'product', 'countNums', 'stdDev', 'stdDevp', 'var', 'varp'];
const ITEMS = [
  'data', 'default', 'sum', 'countA', 'avg', 'max', 'min', 'product', 'count', 'stdDev', 'stdDevP', 'var', 'varP', 'grand',
  'blank',
];
const SUBTOTALS = ['sum', 'countA', 'avg', 'max', 'min', 'product', 'count', 'stdDev', 'stdDevP', 'var', 'varP'].map((name) =>
  `${name}Subtotal`);
const AXES = [undefined, 'axisRow', 'axisCol', undefined, 'axisPage', undefined, undefined, undefined, 'axisValues'];

// Texts come behind the record, in this order; those for errors and empty cells are there unless a bit says that they are not.
const absent = (name: string): BitField => ({
  bits: 1,
  read(value, { marks }) { if (!value) marks.add(name); },
  write: (from) => (getAttribute(from, name) === undefined ? 1 : 0),
});
// 1 is no, and so is no attribute
const opposite = (name: string): readonly [1, string, readonly string[], string] => [1, name, ['1', '0'], '0'];

const VIEW: readonly Field[] = [
  u8('createdVersion', { usual: 0 }),
  flags(4, '+showItems', 'editData', 'disableFieldList', 1, '-showCalcMbrs', '-visualTotals', '+showMultipleLabel', 1,
    '-showDataDropDown', 3, '-showDrill', 'printDrill', '+showMemberPropertyTips',
    '-showDataTips', bits(7, 'indent', 1), '-showHeaders', '-showDropZones', opposite('asteriskTotals'), 'showEmptyRow',
    'showEmptyCol', '+enableWizard', '+enableDrill', '+enableFieldProperties',
    '+preserveFormatting'),
  flags(4, 'useAutoFormatting', 'showError', '+showMissing', 'pageOverThenDown', 'subtotalHiddenItems', '+rowGrandTotals',
    '+colGrandTotals', 'fieldPrintTitles', 1, 'itemPrintTitles', 'mergeItem',
    '?dataCaption', '?grandTotalCaption', '?pageStyle', '?pivotTableStyle', '?vacatedStyle', 'applyNumberFormats',
    'applyFontFormats', 'applyAlignmentFormats', 'applyBorderFormats',
    'applyPatternFormats', 'applyWidthHeightFormats', '?tag', 1, '+compact', 'outline', 'outlineData', '+compactData',
    'gridDropZones', 'published', absent('errorCaption'), absent('missingCaption')),
  flags(3, '-immersive', '-multipleFieldFilters', '?rowHeaderCaption', '?colHeaderCaption', 'fieldListSortAscending', 1,
    '-customListSort', 17),
  word('u8', 'dataOnRows', [undefined, '1', '0'], '0'), u8('pageWrap', { usual: 0 }), u8('updatedVersion', { usual: 0 }),
  u8('minRefreshableVersion', { usual: 0 }),
  i32('dataPosition', { none: -1 }), u16('autoFormatId'), skip(2), u32('chartFormat', { usual: 0 }), u32('cacheId'), text('name'),
  ...maybe('dataCaption', 'grandTotalCaption', 'errorCaption', 'missingCaption', 'pageStyle', 'pivotTableStyle', 'vacatedStyle',
    'tag', 'colHeaderCaption', 'rowHeaderCaption'),
];

const FIELD: readonly Field[] = [
  flags(1, [3, 'axis', AXES], 'dataField', 4),
  flags(3, '+defaultSubtotal', ...SUBTOTALS, 4, 'allDrilled', '-showDropDowns', 'hiddenLevel', '?uniqueMemberProperty',
    '+compact', '?name', '?subtotalCaption', 'dataSourceSort'),
  u32('numFmtId', { none: NONE }),
  flags(4, '+dragToRow', '+dragToCol', '+dragToPage', '+dragOff', '+dragToData', '+showAll', '+outline', 'insertBlankRow',
    '+subtotalTop', 'serverField', 1, 'insertPageBreak',
    [2, 'sortType', ['manual', 'descending', undefined, 'ascending']], 'autoShow', '+topAutoShow', 'hideNewItems',
    'measureFilter', 'includeNewItemsInFilter', 'multipleItemSelectionAllowed',
    'nonAutoSortDefault', 'showPropCell', 'showPropTip', 'showPropAsCaption', 'defaultAttributeDrillState', 7),
  i32('itemPageCount', { usual: 10 }), u32('rankBy', { none: NONE }), ...maybe('name', 'subtotalCaption', 'uniqueMemberProperty'),
];

// The children of the element as one list of numbers, with how many there are in front or as many as there is room for.
const numbers = (
  name: string, key: string, { usual, isCounted }: { readonly usual?: number; readonly isCounted?: boolean } = {},
): Field => custom(
  (reader, { element }) => {
    for (let left = isCounted ? reader.u32() : Infinity; left > 0 && reader.left >= 4; left--) {
      const value = reader.i32();
      add(element, name, value === usual ? {} : { [key]: String(value) });
    }
  },
  (out, { element }) => {
    const all = [...elements(element, name)];
    if (isCounted) out.u32(all.length);
    for (const { attributes } of all) out.u32((Number(attributes[key] ?? usual ?? 0) || 0) >>> 0);
  },
);
const hasChild = (name: string) => ({ element }: Source): boolean => elements(element, name).next().value !== undefined;

// ---- which cells a rule is for ----

const AREA: readonly Field[] = [
  i32('field', { usual: -1, none: -1 }),
  flags(4, [8, 'type', ['none', 'normal', 'data', 'all', 'origin', 'button', 'topEnd'], 'normal'], '+dataOnly', 'labelOnly',
    'grandRow', 'grandCol', 'cacheIndex', '+outline', '?offset',
    'collapsedLevelsAreSubtotals', [4, 'axis', AXES], {
      bits: 8,
      read(value, to) { if (getAttribute(to, 'axis') !== undefined) setAttribute(to, 'fieldPosition', String(value)); },
      write: (from) => Number(getAttribute(from, 'fieldPosition') ?? 0) || 0,
    }, 4),
  ifAny('offset', range('offset')),
];
const HAS_SUBTOTAL: BitField = {         // whether it is for cells that are no subtotals
  bits: 1, read() {},
  write: ({ element: { attributes } }) => (['defaultSubtotal', ...SUBTOTALS].some((name) => isYes(attributes[name])) ? 0 : 1),
};
const RULES: readonly Shape[] = [
  many(247, 248, 'x:pivotArea', AREA),
  list(249, 250, 'x:references', 'x:reference'),
  many(251, 252, 'x:reference',
    [u32('field'), count('x:x'), flags(3, HAS_SUBTOTAL, 'defaultSubtotal', ...SUBTOTALS, 3, '+selected', 7)]),
  many(382, 383, 'x:x', [u32('v')], { inside: 'x:reference' }),
];

// ---- what Excel 2010 added ----

const [VIEW_14, FIELD_14, DATA_14, CACHE_14] = [
  '{962EF5D1-5CA2-4C93-8EF4-DBF5C05439D2}', '{2946ED86-A175-432A-8AC1-64E0C546D7DE}', '{E15A36E0-9728-4E99-A89B-3F7291B0FE68}',
  '{725AE2AE-9491-48BE-B2B4-4EB974FC3084}',
];

export const PIVOT_TABLE_SHAPES: readonly Shape[] = [
  many(280, 315, 'x:pivotTableDefinition', VIEW),
  many(314, 313, 'x:location', [
    range(), u32('firstHeaderRow'), u32('firstDataRow'), u32('firstDataCol'), u32('rowPageCount', { usual: 0 }),
    u32('colPageCount', { usual: 0 }),
  ]),
  list(287, 288, 'x:pivotFields', 'x:pivotField'),
  many(285, 286, 'x:pivotField', FIELD),
  list(283, 284, 'x:items', 'x:item'),
  many(282, 281, 'x:item', [
    word('u8', 't', ITEMS, 'data'), flags(2, 'h', '-sd', 'f', 'm', '?n', 'd', 'c', '-e', 's', 7), u32('x', { none: NONE }),
    ...maybe('n'),
  ]),
  many(459, 460, 'x:autoSortScope'),
  many(309, 310, 'x:rowFields', [numbers('x:field', 'x', { isCounted: true })]),
  many(311, 312, 'x:colFields', [numbers('x:field', 'x', { isCounted: true })]),
  list(299, 300, 'x:rowItems', 'x:i'),
  list(301, 302, 'x:colItems', 'x:i'),
  many(297, 298, 'x:i',
    [u16('r', { usual: 0 }), word('u8', 't', ITEMS, 'data'), skip(1), count('x:x'), u32('i', { usual: 0, none: NONE })]),
  more(388, 389, 'x:i', [numbers('x:x', 'v', { usual: 0 })], { when: hasChild('x:x') }),
  list(291, 292, 'x:pageFields', 'x:pageField'),
  many(289, 290, 'x:pageField',
    [i32('fld'), u32('item', { none: 0x1000fe }), i32('hier'), flags(1, '?name', '?cap', 6), ...maybe('name', 'cap')]),
  list(295, 296, 'x:dataFields', 'x:dataField'),
  many(293, 294, 'x:dataField', [
    u32('fld'), word('u32', 'subtotal', FUNCTIONS, 'sum'), word('u32', 'showDataAs', DATA_AS.slice(0, 9), 'normal'),
    i32('baseField', { usual: -1 }), u32('baseItem', { usual: 1048832 }),
    u32('numFmtId', { usual: 0 }), flags(1, '?name', 7), ...maybe('name'),
  ]),
  list(305, 306, 'x:formats', 'x:format'),
  many(303, 304, 'x:format', [word('u16', 'action', ['blank', 'formatting'], 'formatting'), u32('dxfId', { none: NONE })]),
  list(560, 561, 'x:conditionalFormats', 'x:conditionalFormat'),
  many(558, 559, 'x:conditionalFormat', [
    word('u32', 'scope', ['selection', 'data', 'field'], 'selection'),
    word('u32', 'type', ['none', 'all', 'row', 'column'], 'none'), u32('priority'),
  ]),
  list(641, 642, 'x:pivotAreas', 'x:pivotArea'),
  list(483, 484, 'x:chartFormats', 'x:chartFormat'),
  many(481, 482, 'x:chartFormat', [u32('chart'), u32('format'), yes('u32', 'series')]),
  styleChoice('x:pivotTableStyleInfo'),
  many(599, 600, 'x:filters', [count('x:filter')], { when: ({ parent }) => parent?.element.name === 'x:pivotTableDefinition' }),
  many(601, 602, 'x:filter', [
    u32('fld'), u32('mpFld', { none: NONE }), word('u32', 'type', PIVOT_FILTERS), skip(4), u32('id'),
    u32('iMeasureFld', { none: NONE }), u32('iMeasureHier', { none: NONE }),
    flags(2, '?name', '?description', '?stringValue1', '?stringValue2', 12),
    ...maybe('name', 'description', 'stringValue1', 'stringValue2'),
  ], { when: ({ element }) => element.attributes['fld'] !== undefined }),
  ...RULES,
  many(1062, 1063, 'x14:pivotTableDefinition', [
    skip(4),
    flags(1, 'fillDownLabelsDefault', 'visualTotalsForSets', 'enableEdit', 'autoApply', opposite('hideValuesRow'),
      'calculatedMembersInFilters', 2),
    word('u32', 'allocationMethod', ['equalAllocation', 'equalIncrement', 'weightedAllocation', 'weightedIncrement'],
      'equalAllocation'), ...['altText', 'altTextSummary', 'weightExpression'].map(nullable),
  ], { uri: VIEW_14 }),
  one(1061, 'x14:pivotField', [skip(4), yes('u32', 'fillDownLabels'), yes('u32', 'ignore')], { uri: FIELD_14 }),
  one(1044, 'x14:dataField', [
    skip(4), word('u32', 'pivotShowAs', DATA_AS, 'normal'), i32('sourceField', { none: -1 }), flags(1, '?uniqueName', 7),
    ...maybe('uniqueName'),
  ], { uri: DATA_14 }),
];

// ---- the cache ----

const BUILTIN: BitField = {                // the name is one with a meaning, and is said without its prefix
  bits: 1,
  read(value, { marks }) { if (value) marks.add('builtin'); },
  write: (from) => (getAttribute(from, 'name')?.startsWith(PREFIX) ? 1 : 0),
};
const PREFIX = '_xlnm.';
const PLACE: readonly Field[] = [
  flags(3, '?name', 7, BUILTIN, 7, '?r:id', '?sheet', 6), ...maybe('sheet', 'r:id'),
  custom(
    (reader, to, book) => {
      if (to.marks.has('name')) setAttribute(to, 'name', (to.marks.has('builtin') ? PREFIX : '') + escape(readText(reader)));
      else range().read(reader, to, book);
    },
    (out, from, book) => {
      const name = getAttribute(from, 'name');
      if (name === undefined) range().write(out, from, book);
      else writeText(out, unescape(name.startsWith(PREFIX) ? name.slice(PREFIX.length) : name));
    },
  ),
];

// A calculated field: the formula names other fields by their places in a list that follows, see pivot-names.ts.
const FIELD_FORMULA: Field = custom(
  (reader, to, book) => setAttribute(to, 'formula', escape(readParsed(reader, book))),
  (out, from, book) => writeParsed(out, unescape(getAttribute(from, 'formula') ?? ''), book),
);
const MAPS: Field = custom(
  (reader, { element }) => {
    const more = Number(element.attributes['mappingCount'] ?? 0);
    if (more) numbers('x:mpMap', 'v').read(reader.sub(reader.u32()), { element, marks: new Set() }, NO_BOOK);
  },
  (out, from) => {
    const all = [...elements(from.element, 'x:mpMap')];
    if (Number(from.element.attributes['mappingCount'] ?? 0)) {
      out.u32(all.length * 4);
      numbers('x:mpMap', 'v').write(out, from, NO_BOOK);
    }
  },
);
const NO_BOOK = {} as Book;

const isOnlyDates = (from: Source): boolean =>
  isYes(getAttribute(from, 'containsDate')) && !isYes(getAttribute(from, 'containsMixedTypes'));
const HAS_LIMITS: BitField = {
  bits: 1,
  read(value, { marks }) { if (value) marks.add('limits'); },
  write: (from) => (hasLimits(from) ? 1 : 0),
};
const hasLimits = (from: Source): boolean => (getAttribute(from, 'minValue') ?? getAttribute(from, 'minDate')) !== undefined;
const LIMITS = limits(['minValue', 'maxValue'], ['minDate', 'maxDate'], isOnlyDates);
const SHARED: readonly Field[] = [
  flags(2, '+containsSemiMixedTypes', '+containsNonDate', 'containsDate', '+containsString', 'containsBlank',
    'containsMixedTypes', 'containsNumber', 'containsInteger', HAS_LIMITS, 'longText', 6),
  custom(
    (reader, to) => { const items = reader.u32(); if (items) setAttribute(to, 'count', String(items)); },
    (out, { element }) => { out.u32([...elements(element)].length); },
  ),
  custom(
    (reader, to, book) => { if (to.marks.has('limits')) LIMITS.read(reader, to, book); },
    (out, from, book) => { if (hasLimits(from)) LIMITS.write(out, from, book); },
  ),
];

// ---- values ----

type Value = readonly [name: string, read: (reader: Reader) => string | undefined,
  write: (out: Writer, value: string) => unknown];
const MISSING: Value = ['x:m', () => undefined, () => {}];
const NUMBER: Value = ['x:n', (reader) => String(reader.f64()), (out, value) => out.f64(Number(value) || 0)];
const LOGICAL: Value = ['x:b', (reader) => (reader.u8() ? '1' : '0'), (out, value) => out.u8(isYes(value) ? 1 : 0)];
const ERROR: Value = [
  'x:e', (reader) => errorName(reader.u8()), (out, value) => out.u8(errorCode(value as Parameters<typeof errorCode>[0])),
];
const TEXT: Value = ['x:s', (reader) => escape(readText(reader)), (out, value) => writeText(out, unescape(value))];
const DATE: Value = ['x:d', readDate, writeDate];
// from record 20 on, and with more to say from 27 on
export const VALUES: readonly Value[] = [MISSING, NUMBER, LOGICAL, ERROR, TEXT, DATE];

const value = ([, read, write]: Value): Field => custom(
  (reader, to) => { const found = read(reader); if (found !== undefined) setAttribute(to, 'v', found); },
  (out, from) => { write(out, getAttribute(from, 'v') ?? ''); },
);
const ADDED: readonly Field[] = [
  flags(2, 'u', 'f', '?c', 13), ifAny('c', nullable('c')), numbers('x:x', 'v', { usual: 0, isCounted: true }),
];
const hasMore = ({ element: { attributes: { u, f, c }, children } }: Source): boolean =>
  u !== undefined || f !== undefined || c !== undefined || children.length > 0;
const VALUE_SHAPES = VALUES.flatMap((one, i): Shape[] => [
  { name: one[0], record: 20 + i, fields: [value(one)], when: (source) => !hasMore(source) },
  { name: one[0], record: 27 + i, fields: [value(one), ...ADDED], when: hasMore },
]);

// Many values of the same kind in one record.
const RUNS: Readonly<Record<number, Value>> = { 0x01: NUMBER, 0x02: TEXT, 0x10: ERROR, 0x20: DATE };
const RUN: Field = custom(
  (reader, { element }) => {
    const kind = RUNS[reader.u16()];
    if (kind) for (let left = reader.u32(); left > 0; left--) add(element, kind[0], { v: kind[1](reader) ?? '' });
  },
  () => {},
);
const run = (name: string): Shape => more(191, 192, name, [RUN], { only: 'reading' });

// The names of fields that a formula uses. SpreadsheetML has no elements for them, so these are without its prefix.
export const NAMES = 'pivotNames';
const NAME_SHAPES: readonly Shape[] = [
  many(253, 254, NAMES, [count('name')]),
  many(255, 256, 'name', [i32('field'), u8('function', { none: 0xff }), flags(1, 'isMissing', 7)]),
  many(257, 258, 'pairs', [count('pair')]),
  many(259, 260, 'pair', [flags(1, 'isPosition', 'isRelative', 6), u32('field'), i32('item')]),
];

export const PIVOT_CACHE_SHAPES: readonly Shape[] = [
  many(179, 180, 'x:pivotCacheDefinition', [
    u8('refreshedVersion', { usual: 0 }), u8('minRefreshableVersion', { usual: 0 }), u8('createdVersion', { usual: 0 }),
    flags(1, '+saveData', 'invalid', 'refreshOnLoad', 'optimizeMemory', '+enableRefresh', 'backgroundQuery', 'upgradeOnRefresh',
      'tupleCache'),
    u32('missingItemsLimit', { none: NONE }), f64('refreshedDate', { usual: 0 }),
    flags(1, '?refreshedBy', '?r:id', 'supportSubquery', 'supportAdvancedDrill', 4), u32('recordCount', { usual: 0 }),
    ...maybe('refreshedBy', 'r:id'),
    custom(() => {}, (out, from) => { if (getAttribute(from, 'refreshedBy') === undefined) out.u32(0); }),
  ]),
  many(185, 186, 'x:cacheSource',
    [word('u32', 'type', ['worksheet', 'external', 'consolidation', 'scenario']), u32('connectionId', { usual: 0 })]),
  many(187, 188, 'x:worksheetSource', PLACE),
  many(207, 208, 'x:consolidation', [flags(2, '+autoPage', 15)]),
  list(209, 210, 'x:pages', 'x:page'),
  list(211, 212, 'x:page', 'x:pageItem'),
  many(213, 214, 'x:pageItem', [text('name')]),
  list(215, 216, 'x:rangeSets', 'x:rangeSet'),
  many(217, 218, 'x:rangeSet', [...['i1', 'i2', 'i3', 'i4'].map((name) => u32(name, { none: NONE })), ...PLACE]),
  list(181, 182, 'x:cacheFields', 'x:cacheField'),
  many(183, 184, 'x:cacheField', [
    flags(2, 'serverField', '-uniqueList', '+databaseField', '?caption', 'memberPropertyField', 3, '?formula', '?propertyName',
      6), u32('numFmtId', { none: NONE }), u16('sqlType', { usual: 0 }),
    u32('hierarchy', { usual: 0 }), u32('level', { usual: 0 }), u32('mappingCount', { usual: 0 }), text('name'),
    ...maybe('caption'), ifAny('formula', FIELD_FORMULA), MAPS, ...maybe('propertyName'),
  ]),
  many(189, 190, 'x:sharedItems', SHARED), run('x:sharedItems'), run('x:groupItems'),
  ...VALUE_SHAPES,
  many(219, 220, 'x:fieldGroup', [u32('par', { none: NONE }), u32('base', { none: NONE })]),
  many(223, 224, 'x:rangePr', [
    word('u8', 'groupBy', ['range', 'seconds', 'minutes', 'hours', 'days', 'months', 'quarters', 'years'], 'range'),
    flags(1, '+autoStart', '+autoEnd', {
      bits: 1,
      read(value, { marks }) { if (value) marks.add('dates'); },
      write: (from) => (getAttribute(from, 'startDate') === undefined ? 0 : 1),
    }, 5),
    limits(['startNum', 'endNum'], ['startDate', 'endDate'],
      (from) => 'marks' in from && (from.marks as ReadonlySet<string>).has('dates')), f64('groupInterval', { usual: 1 }),
  ]),
  list(225, 226, 'x:discretePr', 'x:x'),
  one(26, 'x:x', [u32('v')], { inside: 'x:discretePr' }),
  many(221, 222, 'x:groupItems',
    [
      custom((reader, to) => setAttribute(to, 'count', String(reader.u32())), (out, { element }) => {
        out.u32([...elements(element)].length);
      }),
    ]),
  list(243, 244, 'x:calculatedItems', 'x:calculatedItem'),
  many(245, 246, 'x:calculatedItem', [skip(4, 0xff), FIELD_FORMULA]),
  ...RULES,
  many(1066, 1067, 'x14:pivotCacheDefinition', [
    skip(4), flags(1, 'slicerData', 'supportSubqueryCalcMem', 'supportSubqueryNonVisual', 'supportAddCalcMems', 4),
    u32('pivotCacheId'),
  ], { uri: CACHE_14 }),
  ...NAME_SHAPES,
];
