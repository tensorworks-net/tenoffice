import { expect, test } from 'vitest';
import { Package } from '../../core/package/opc.ts';
import type { XmlElement } from '../../core/package/xml.ts';
import type { Drawing, Group } from '../../core/drawing/model.ts';
import { createWorkbook, read, write } from '../index.ts';
import type { SheetDrawing, SheetTable, Slicer, Workbook } from '../model.ts';
import { readSlicerCaches, readSlicers, withoutSlicers, withSlicers } from './slicers.ts';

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
  caches = readSlicerCaches(file, BOOK, load, { 4: { fields: [{ name: 'City', items: ['Oslo', 'Rome', null] }] } }),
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
        cache: 'A', items: { from: 'table', table: '7', column: 2, descending: true }, // the number of the column, not yet its place
      },
    ],
    [
      'two',
      {
        cache: 'B', items: {
          from: 'pivot', list: [{ text: 'Rome', empty: true }, { text: 'Oslo', chosen: true }, { text: '(blank)', value: null }],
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
    caption: 'Day', cache: 'T',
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
  const lost: string[] = [], shown = withSlicers([drawing('When'), drawing('other')], slicers, (name) => { lost.push(name); });
  expect(shown).toEqual([{ ...drawing(''), drawing: { type: 'object', id: '1', name: 'When' }, slicer }]);
  expect(lost).toEqual(['other']);
});

test('a slicer in a group is a drawing of its own, at the same place', () => {
  const frame = { x: 10, y: 20, width: 200, height: 100 };
  const child = (id: string, extra?: string): Drawing => ({ type: 'object', id, frame: { x: 1, y: 1, width: 5, height: 5 }, ...(extra && { extra }) });
  const slicer = child('2', '<sle:slicer xmlns:sle="http://schemas.microsoft.com/office/drawing/2010/slicer" name="City"/>');
  const group = (children: readonly Drawing[]): Group => ({ type: 'group', id: '1', frame, inner: { x: 0, y: 0, width: 10, height: 10 }, children });
  const anchor = { x: 30, y: 30, width: 100, height: 50 };
  expect(withoutSlicers(group([child('3'), slicer]))).toEqual({ rest: group([child('3')]), slicers: [{ anchor, drawing: slicer }] });
  expect(withoutSlicers(group([slicer]))).toEqual({ slicers: [{ anchor, drawing: slicer }] });
  const others = group([child('3')]);
  expect(withoutSlicers(others)).toEqual({ rest: others, slicers: [] });
});

// ---- there and back ----

const plain = createWorkbook({ sheets: [{ name: 'Data', rows: [['City', 'Day', 'Count'], ['Oslo', 46000, 1], ['Rome', 46040, 2], ['Oslo', 46100, 3]] }] });
const table: SheetTable = {
  id: '1', name: 'Trips', range: 'A1:C4', columns: [{ name: 'City' }, { name: 'Day' }, { name: 'Count' }],
  filter: { range: 'A1:C4', columns: { 0: { type: 'values', values: ['Rome'] } } },
};
const place = { x: 0, y: 0, width: 144, height: 200 };
const drawn = (id: string, name: string, slicer: Slicer): SheetDrawing => ({ anchor: place, drawing: { type: 'object', id, name }, slicer });
const pivots = [{ sheet: plain.sheets[0]!.id, name: 'Pivot' }];
const book: Workbook = {
  ...plain,
  pivotCaches: {
    3: { source: 'Trips', fields: [{ name: 'City', items: ['Oslo', 'Rome'] }, { name: 'Day', items: [46000, 46040, 46100], dates: true }, { name: 'Count' }] },
  },
  sheets: [{
    ...plain.sheets[0]!, tables: [table],
    pivots: [{
      name: 'Pivot', range: 'F1', cache: '3', rowFields: [0], dataFields: [{ field: 2 }],
      fields: { City: { hidden: ['Oslo'], sliced: true }, Day: { filters: [{ type: 'dateBetween', values: [46023, 46053] }] } },
    }],
    drawings: [
      drawn('2', 'City', { caption: 'Where', style: 'SlicerStyleDark2', columns: 2, first: 1, locked: true, rowHeight: 19, cache: 'Slicer_City', items: { from: 'table', table: '1', column: 0, descending: true, noData: 'hidden' } }),
      drawn('3', 'City 1', { rowHeight: 19, cache: 'Slicer_City1', items: { from: 'pivot', field: 'City', pivots, list: [{ text: 'Oslo', empty: true }, { text: 'Rome', chosen: true }], listOrder: false, gone: false, noData: 'inPlace' } }),
      drawn('4', 'Day', { caption: 'Day', cache: 'NativeTimeline_Day', items: { from: 'dates', field: 'Day', pivots, level: 'days', start: '2025-01-01', end: '2027-01-01', chosen: { start: '2026-01-01', end: '2026-01-31' }, scroll: '2026-01-01', hides: ['selection'] } }),
    ],
  }],
};
const slicersIn = ({ sheets }: Workbook) => sheets.flatMap(({ drawings = [] }) => drawings.map(({ drawing, slicer }) => ({ name: drawing.name, ...slicer })));

test.each(['xlsx', 'xlsb'] as const)('%s: slicers and timelines are written from the model, with what the tables say is chosen', async (format) => {
  const back = await read(await write(book, format));
  expect(slicersIn(back)).toEqual(slicersIn(book));
  expect(back.names).toEqual([]);          // the names of their caches are no others
  const { Day, City } = back.sheets[0]!.pivots![0]!.fields!;
  expect([Day, City]).toEqual([{ filters: [{ type: 'dateBetween', values: [46023, 46053] }] }, { hidden: ['Oslo'], sliced: true }]);
  // What is chosen in the tables counts, and not what the slicer had; and without the period there is something of Oslo
  const [pivot] = book.sheets[0]!.pivots!, others = { ...book, sheets: [{ ...book.sheets[0]!, pivots: [{ ...pivot!, fields: { City: { hidden: ['Rome'] }, Day: {} } }] }] };
  const [, city, day] = slicersIn(await read(await write(others, format)));
  expect(city?.items).toMatchObject({ list: [{ text: 'Oslo', chosen: true }, { text: 'Rome' }] });
  expect(day?.items).not.toHaveProperty('chosen');
});

test('slicers that are new get names, and one without anything to filter is told and left out', async () => {
  const lost: string[] = [], items = { from: 'table', table: '1', column: 2 } as const;
  const made = { ...book, names: [{ name: 'slicer_count', formula: '1' }], sheets: [{ ...book.sheets[0]!, drawings: [
    drawn('2', 'Count', { items }), drawn('3', 'Count', { items }), drawn('4', 'Gone', { items: { ...items, table: '9' } }),
  ] }] };
  const back = await read(await write(made, 'xlsx', { onWarning: ({ message }) => { lost.push(message); } }));
  expect(slicersIn(back).map(({ name, cache }) => [name, cache])).toEqual([['Count', 'Slicer_Count1'], ['Count 1', 'Slicer_Count1']]);
  expect(lost).toEqual(['The slicer Gone is left out, for what it filters is gone']);
});

test.each(['xlsx', 'xlsb'] as const)('%s: a slicer of a cube is written as it was', async (format) => {
  const cube = '<x14:slicer level="1"/><x14:slicerCacheDefinition name="Slicer_Where" sourceName="[Place].[All]"><x14:data><x14:olap pivotCacheId="5">' +
    '<x14:levels count="2"><x14:level uniqueName="[Place].[(All)]" count="0"/><x14:level uniqueName="[Place].[City]" sourceCaption="City" count="2" sortOrder="descending"><x14:ranges>' +
    '<x14:range startItem="0"><x14:i n="[Place].[City].&amp;[1]" c="Oslo"><x14:p n="[Place].[All]"/></x14:i><x14:i n="[Place].[City].&amp;[2]" c="Rome" nd="1"/></x14:range></x14:ranges></x14:level></x14:levels>' +
    '<x14:selections count="1"><x14:selection n="[Place].[City].&amp;[1]"><x14:p n="[Place].[All]"/></x14:selection></x14:selections></x14:olap></x14:data></x14:slicerCacheDefinition>';
  const items = { from: 'pivot', list: [{ text: 'Oslo', chosen: true }, { text: 'Rome', empty: true }], cube } as const;
  const back = await read(await write({ ...book, sheets: [{ ...book.sheets[0]!, drawings: [drawn('2', 'Where', { rowHeight: 19, cache: 'Slicer_Where', items })] }] }, format));
  // Records have an order of their own, and do not say what can be counted
  const inOrder = (text: string): string => text.replaceAll(/(<x14:(?:levels|selections)) count="\d+"/g, '$1')
    .replaceAll(/(<[\w:]+)((?: \w+="[^"]*")+)/g, (_, name: string, attributes: string) => name + attributes.match(/ \w+="[^"]*"/g)!.sort().join(''));
  const plain = slicersIn(back).map((one) => ({ ...one, items: { ...one.items, cube: inOrder((one.items as typeof items).cube) } }));
  expect(plain).toEqual([{ name: 'Where', rowHeight: 19, cache: 'Slicer_Where', items: { ...items, cube: inOrder(cube) } }]);
});
