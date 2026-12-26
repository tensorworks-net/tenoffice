// The records of slicers: what one filters, and how those of a sheet look. Timelines are XML in this format too.
import { elements } from '../../../core/package/xml.ts';
import { escape, unescape } from '../../xlsx/fields.ts';
import {
  add, count, custom, flags, getAttribute, ifAny, nullable, readText, setAttribute, skip, text, u32, writeText, type Field,
} from '../fields.ts';
import { many, one, type Shape } from '../tree.ts';

export const SINCE_2013 = 0x0f03;

const ORDER = ['natural', 'ascending', 'descending'] as const, NO_DATA = ['none', 'showItemsWithDataAtTop', 'showItemsWithNoData'] as const;
const SORTED = [2, 'sortOrder', ORDER, 'ascending'] as const, CROSS = [2, 'crossFilter', NO_DATA, 'showItemsWithDataAtTop'] as const;

// Several of something in one record, their number in front.
const several = (name: string, fields: readonly Field[]): Field => custom(
  (reader, to, book) => {
    for (let left = reader.u32(); left > 0 && reader.left; left--) {
      const element = add(to.element, name), frame = { element, parent: to, marks: new Map<string, number>() };
      for (const field of fields) field.read(reader, frame, book);
    }
  },
  (out, from, book) => {
    const all = elements(from.element, name);
    out.u32(all.length);
    for (const element of all) for (const field of fields) field.write(out, { element, parent: from }, book);
  },
);
// The names of what a member of a cube is in: their number is in a byte with a bit, or in four of its own.
const parents = (isShort: boolean): readonly Field[] => [
  custom(
    (reader, to) => {
      const value = isShort ? reader.u8() : reader.u32();
      to.marks.set('x14:p', isShort ? value >> 1 : value);
      if (isShort && value & 1) setAttribute(to, 'nd', '1');
    },
    (out, from) => {
      const all = elements(from.element, 'x14:p').length;
      if (isShort) out.u8((Math.min(all, MOST_PARENTS) << 1) | Number(getAttribute(from, 'nd') === '1')); else out.u32(all);
    },
  ),
  text('n'),
  ...(isShort ? [nullable('c')] : []),
  custom(
    (reader, { element, marks }) => {
      for (let left = marks.get('x14:p') ?? 0; left > 0 && reader.left; left--) add(element, 'x14:p', { n: escape(readText(reader)) });
    },
    (out, { element }) => {
      for (const { attributes } of elements(element, 'x14:p').slice(0, isShort ? MOST_PARENTS : undefined)) writeText(out, unescape(attributes['n'] ?? ''));
    },
  ),
];
const MOST_PARENTS = 127;

export const SLICER_CACHE_SHAPES: readonly Shape[] = [
  many(1077, 1078, 'x14:slicerCacheDefinition', [text('name'), text('sourceName')], { front: 1075, back: 1076, first: 'x14:pivotTables' }), // which Excel misses in the slicers of tables
  one(1085, 'x14:pivotTables', [several('x14:pivotTable', [u32('tabId'), text('name')])]),
  many(1100, 1101, 'x14:tabular', [skip(4), u32('pivotCacheId'), flags(1, SORTED, CROSS, '+customListSort', '+showMissing', 2)], { group: 'x14:data' }),
  one(1102, 'x14:items', [several('x14:i', [u32('x'), flags(1, 's', 'nd', 6)])]),
  many(1086, 1087, 'x14:olap', [u32('pivotCacheId')], { group: 'x14:data' }),
  many(1088, 1089, 'x14:levels', [count('x14:level')]),
  many(1090, 1091, 'x14:level', [u32('count'), flags(1, [2, 'sortOrder', ORDER], CROSS, 4), text('uniqueName'), nullable('sourceCaption')]),
  many(1092, 1093, 'x14:ranges'),
  many(1094, 1095, 'x14:range', [u32('startItem'), count('x14:i')]),
  one(1096, 'x14:i', parents(true), { inside: 'x14:range' }),
  many(1097, 1099, 'x14:selections', [count('x14:selection')]),
  one(1098, 'x14:selection', parents(false)),
  many(2077, 2078, 'x15:tableSlicerCache', [skip(4), u32('column'), u32('tableId'), flags(1, SORTED, CROSS, '+customListSort', 3)], {
    uri: '{2F2917AC-EB37-4324-AD4E-5DD8C200BD13}', version: SINCE_2013,
  }),
  one(2105, 'x15:slicerCacheHideItemsWithNoData', [
    skip(4), skip(4, 1), several('x15:slicerCacheOlapLevelName', [u32('count'), text('uniqueName')]),
  ], { uri: '{470722E0-AACD-4C17-9CDC-17EF765DBC7E}', version: SINCE_2013 }),
];

export const SLICER_SHAPES: readonly Shape[] = [
  many(1115, 1116, 'x14:slicers'),
  many(1083, 1084, 'x14:slicer', [
    flags(1, '+showCaption', '?caption', '?style', 'lockedPosition', 4), u32('startItem', { usual: 0 }), u32('columnCount', { usual: 1 }),
    u32('level', { usual: 0 }), u32('rowHeight'), text('name'), text('cache'), ifAny('caption', text('caption')), ifAny('style', text('style')),
  ]),
];
