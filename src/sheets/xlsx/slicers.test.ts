import { expect, test } from 'vitest';
import { Package } from '../../core/package/opc.ts';
import type { XmlElement } from '../../core/package/xml.ts';
import type { SheetDrawing } from '../model.ts';
import { readSlicerCaches, readSlicers, withSlicers } from './slicers.ts';

const X14 = 'xmlns="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"',
  X15 = 'xmlns:x15="http://schemas.microsoft.com/office/spreadsheetml/2010/11/main"';
const BOOK = '/xl/workbook.xml', SHEET = '/xl/worksheets/sheet1.xml';

// A package with these caches and views, as their kinds and texts.
function pack(...parts: readonly (readonly [source: string, kind: string, text: string])[]): {
  readonly file: Package;
  readonly load: (what: string, part?: string) => XmlElement | undefined;
} {
  const file = new Package();
  for (const [i, [source, kind, text]] of parts.entries()) {
    file.set(`/xl/${kind}${i}.xml`, 'application/vnd.ms-excel.slicer+xml', text);
    file.relate(source, kind, `/xl/${kind}${i}.xml`, { uri: `http://schemas.microsoft.com/office/2007/relationships/${kind}` });
  }
  return { file, load: (_what, part) => (part === undefined ? undefined : file.xml(part)) };
}
const slicersOf = (
  { file, load }: ReturnType<typeof pack>,
  caches = readSlicerCaches(file, BOOK, load, [{ fields: [{ name: 'City', items: ['Oslo', 'Rome', null] }] }]),
) => readSlicers(file, SHEET, load, caches);

test('a slicer of a table has its column, one of pivot tables the items of their field', () => {
  const slicers = slicersOf(
    pack(
      [
        BOOK, 'slicerCache',
        `<slicerCacheDefinition ${X14} ${X15} name="A" sourceName="City"><extLst><ext><x15:tableSlicerCache tableId="7" column="2" sortOrder="descending"/></ext></extLst></slicerCacheDefinition>`,
      ],
      [
        BOOK, 'slicerCache',
        `<slicerCacheDefinition ${X14} name="B" sourceName="City"><pivotTables><pivotTable tabId="3" name="Pivot"/></pivotTables><data><tabular pivotCacheId="1"><items><i x="1" nd="1"/><i x="0" s="1"/><i x="2"/></items></tabular></data></slicerCacheDefinition>`,
      ],
      [
        SHEET, 'slicer',
        `<slicers ${X14}><slicer name="one" cache="A" caption="Where" columnCount="2" style="SlicerStyleDark2" rowHeight="241300"/><slicer name="two" cache="B" showCaption="0"/><slicer name="lost" cache="C"/></slicers>`,
      ],
    ),
  );
  expect([...slicers]).toEqual([
    [
      'one',
      {
        caption: 'Where', style: 'SlicerStyleDark2', columns: 2, rowHeight: 19,
        items: { from: 'table', table: '7', column: 1, descending: true },
      },
    ],
    [
      'two',
      {
        items: {
          from: 'pivot', list: [{ text: 'Oslo', chosen: true }, { text: '(blank)', value: null }, { text: 'Rome', empty: true }],
          field: 'City', pivots: [{ sheet: '3', name: 'Pivot' }],
        },
      },
    ],
  ]);
});

test('a timeline has its dates, and the drawing that names it shows it', () => {
  const slicers = slicersOf(
    pack(
      [
        BOOK, 'timelineCache',
        `<timelineCacheDefinition ${X15.replace(':x15', '')} name="T"><state><selection startDate="2026-02-01T00:00:00" endDate="2026-03-31T00:00:00"/><bounds startDate="2026-01-01T00:00:00" endDate="2027-01-01T00:00:00"/></state></timelineCacheDefinition>`,
      ],
      [
        SHEET, 'timeline',
        `<timelines ${X15.replace(':x15', '')}><timeline name="when" cache="T" caption="Day" level="1" showTimeLevel="0" scrollPosition="2026-04-01T00:00:00"/></timelines>`,
      ],
    ),
  );
  const slicer = {
    caption: 'Day',
    items: {
      from: 'dates', level: 'quarters', start: '2026-01-01', end: '2027-01-01',
      chosen: { start: '2026-02-01', end: '2026-03-31' },
      scroll: '2026-04-01',
      hides: ['level'],
    },
  };
  expect(slicers.get('when')).toEqual(slicer);
  const drawing = (name: string): SheetDrawing => ({
    anchor: { x: 0, y: 0, width: 9, height: 9 },
    drawing: {
      type: 'object', id: '1', name: '',
      extra: `<tsle:timeslicer xmlns:tsle="http://schemas.microsoft.com/office/drawing/2012/timeslicer" name="${name}"/>`,
    },
  });
  expect(withSlicers([drawing('when'), drawing('other')], slicers).map((one) => one.slicer)).toEqual([slicer, undefined]);
});
