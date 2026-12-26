// Pivot tables written as Excel 97 files and read again, and those of Excel 95 from records made by hand.
import { expect, test } from 'vitest';
import { readCfb, readStream, writeCfb } from '../../../core/package/cfb.ts';
import type { Writer } from '../../../core/ole/biff/bytes.ts';
import { RECORD, Records } from '../../../core/ole/biff/records.ts';
import { inCodePage } from '../../../core/ole/biff/text.ts';
import { createWorkbook } from '../../create.ts';
import { GridBuilder } from '../../grid.ts';
import type { PivotCache, PivotTable, Workbook } from '../../model.ts';
import { xls } from '../index.ts';
import type { Context } from '../read/context.ts';
import { END, stream, string, type TestRecord } from '../testing.ts';
import { readPivotCaches, readPivotTables } from './index.ts';
import { STORAGE } from './shapes.ts';

const ROWS = [
  ['Who', 'Town', 'On', 'Sum'],
  ['Ann', 'Oslo', 45_300, 5], ['Bob', 'Rome', 45_331.5, 7.5], ['Ann', 'Rome', 45_302, 1], ['Žofie', 'Oslo', 45_400, 2],
] as const;
const FIELDS = [
  { name: 'Who', items: ['Ann', 'Bob', 'Žofie'] }, { name: 'Town', items: ['Oslo', 'Rome'] }, { name: 'On', dates: true }, { name: 'Sum' },
];

function bookWith(pivot: Partial<PivotTable>, cache: Partial<PivotCache> = {}, more: Partial<Workbook> = {}): Workbook {
  const grid = new GridBuilder();
  const dates = { format: { number: 'yyyy-mm-dd' } };
  ROWS.forEach((row, r) => row.forEach((value, c) => grid.cell(r, c, { value, ...(c === 2 && dates) })));
  const pivots = [{ name: 'Sums', range: 'F1:G5', cache: '0', dataFields: [{ field: 3, name: 'Sum of Sum' }], ...pivot }];
  return {
    ...createWorkbook({ sheets: [{ name: 'One', grid: grid.build(), pivots }] }),
    pivotCaches: { 0: { source: 'One!A1:D5', fields: FIELDS, ...cache } }, ...more,
  };
}
const CACHES = STORAGE[8], contentOf = (file: Uint8Array, name: string): Uint8Array => readStream(readCfb(file), name)!;
// Of the first record of a kind: its place in the data, behind number and length.
function placeIn(data: Uint8Array, type: number): number {
  const records = new Records(data);
  while (records.move()) if (records.type === type) return records.at;
  return -1;
}
const read = async (file: Uint8Array, password?: string): Promise<Workbook> =>
  xls.read!(file, { ...(password !== undefined && { password }), onWarning: ({ message }) => { throw new Error(message); } });
async function again(...parts: Parameters<typeof bookWith>): Promise<{ readonly pivot: PivotTable; readonly cache: PivotCache }> {
  const book = await read(await xls.write!(bookWith(...parts)));
  return { pivot: book.sheets[0]!.pivots![0]!, cache: book.pivotCaches!['0']! };
}

test('where the fields are, and what the data is', async () => {
  const dataFields = [{ field: 3, name: 'Most', function: 'max', number: '0.0 "of"' }];
  const pivot = { rowFields: [0], columnFields: [1], pageFields: [2], dataFields };
  const { pivot: found, cache } = await again(pivot);
  expect(found).toMatchObject({ name: 'Sums', range: 'F1:G5', cache: '0', ...pivot });
  expect(cache).toMatchObject({ source: 'One!A1:D5', fields: FIELDS.map(({ name, items }) => (items ? { name, items } : { name })) });
  expect(cache.records).toContain('<x:r><x:x v="2"/><x:x v="0"/><x:d v="2024-04-18T00:00:00"/><x:n v="2"/></x:r>');
});

test('what kinds of values a field has, and how many, is said as LibreOffice wants to know it', async () => {
  const records = new Records(contentOf(await xls.write!(bookWith({ rowFields: [0] })), `${CACHES}/0001`)), fields: number[][] = [];
  while (records.move()) {
    if (records.type !== RECORD.SXFDB) continue;
    const reader = records.reader();
    fields.push([reader.u16(), reader.skip(4).u16()]);
  }
  expect(fields).toEqual([[0x481, 3], [0x481, 2], [0x900, 4], [0x520, 4]]); // those of the last two are not listed
});

test('how fields are sorted, filtered and shown', async () => {
  const pivot: Partial<PivotTable> = {
    rowFields: [0, 1], pageFields: [2],
    dataFields: [{ field: 3, name: 'N', function: 'count' }, { field: 3, name: 'Part', showAs: { as: 'percentOfTotal' } }],
    columnFields: [-2],
    fields: {
      Who: {
        caption: 'Person', hidden: ['Bob'], sort: 'descending', sortBy: 1, layout: 'tabular', subtotals: ['sum', 'max'], blankLine: true,
      },
      Town: { captions: [['Rome', 'Roma']], filters: [{ type: 'captionBeginsWith', values: ['R'] }] },
    },
    options: { totalRow: false, dataCaption: 'Numbers', empty: '-', rowCaption: 'Rows', merged: true },
    style: { name: 'PivotStyleMedium4', rowHeaders: true, columnHeaders: true, columnStripes: true },
  };
  const { pivot: { xml: _, ...found } } = await again(pivot);
  expect(found).toMatchObject(pivot);
});

test('a filter by names is by no measure, whatever number is there', async () => {
  const fields = { Who: { filters: [{ type: 'captionContains', values: ['n'] }] }, Town: { filters: [{ type: 'valueGreaterThan', values: [1], data: 0 }] } };
  const { pivot } = await again({ rowFields: [0, 1], dataFields: [{ field: 3, name: 'Total' }], fields });
  expect(pivot.fields).toMatchObject(fields);
  expect(pivot.fields!['Who']!.filters![0]).not.toHaveProperty('data');
  expect(JSON.stringify(pivot)).not.toContain('iMeasureHier');
});

test('whether there is a row for the caption of the data is told by where the data is', async () => {
  const dataFields = [{ field: 3, name: 'N', function: 'count' }, { field: 3, name: 'Total' }], line = { items: ['Ann'] };
  const valuesRows = await Promise.all([1, 2].map(async (top) => {
    const body = { top, left: 1, rows: [line], columns: [{ data: 0 }, { data: 1 }] };
    const options = top === 2 ? { valuesRow: true } : {};
    return (await again({ rowFields: [0], columnFields: [-2], dataFields, body, options })).pivot.options?.valuesRow;
  }));
  expect(valuesRows).toEqual([undefined, true]);
});

test('groups and what is calculated', async () => {
  const fields = [
    { ...FIELDS[0]!, items: ['Ann', 'Bob', 'Žofie', 'Both'] }, FIELDS[1]!,
    { ...FIELDS[2]!, group: { of: 2, by: 'days', step: 7, start: 45_300, end: 45_400 } as const, items: ['<1/9/2024', 'a', 'b', '>x'] },
    { name: 'Sum', group: { of: 3, by: 'numbers', step: 5, start: 0, end: 10 } as const, items: ['<0', '0-5', '5-10', '>10'] },
    { name: 'Tax', formula: "Sum*0.2+IF('Sum'>3,1)" },
  ];
  const calculated = [{ field: 0, item: 'Both', formula: 'Who[Ann]+Who[Bob]' }];
  const { cache } = await again({ rowFields: [0, 2, 3], dataFields: [{ field: 4, name: 'Taxes' }] }, { fields, calculated });
  expect(cache.fields[2]).toMatchObject({ group: { of: 2, by: 'days', step: 7 } });
  expect(cache.fields[3]).toMatchObject({ group: { of: 3, by: 'numbers', step: 5, start: 0, end: 10 } });
  expect(cache.fields[4]).toMatchObject({ name: 'Tax', formula: 'Sum*0.2+IF(Sum>3,1)' });
  expect(cache.calculated).toMatchObject(calculated);
});

const PIVOT = { rowFields: [0], columnFields: [1], dataFields: [{ field: 3, name: 'Total', number: '0.0 "of"' }] };

test('what nobody has changed is put back as it was', async () => {
  // Two bits that mean nothing to the model: of the table, and of the field of the data
  const file = await xls.write!(bookWith(PIVOT)), names = ['Workbook', `${CACHES}/0001`] as const;
  const [workbook, data] = names.map((name) => contentOf(file, name).slice()) as [Uint8Array, Uint8Array];
  const inTable = placeIn(workbook, RECORD.SXDI) + 8, inData = placeIn(data, RECORD.SXFDB) + 4;
  workbook[inTable] = 7;
  data[inData] = 7;
  const marked = writeCfb({ entries: [['Workbook', workbook], [CACHES, { entries: [['0001', data]] }]] });
  const book = await read(marked), other = await xls.write!(book);
  const written = contentOf(other, 'Workbook'), start = placeIn(written, RECORD.SxView);
  expect(written[start + inTable - placeIn(workbook, RECORD.SxView)]).toBe(7);
  expect(contentOf(other, names[1])).toEqual(data);
  // Then one table more, before it, whose data is new
  const [sheet] = book.sheets, [pivot] = sheet!.pivots!, cache = { source: 'One!A1:B3', fields: FIELDS.slice(0, 2) };
  const added = { name: 'New', range: 'J1:K3', cache: 'new', rowFields: [1], dataFields: [{ field: 0, function: 'count' }] };
  const more = await read(await xls.write!({
    ...book, pivotCaches: { new: cache, ...book.pivotCaches }, sheets: [{ ...sheet!, pivots: [added, pivot!] }],
  }));
  const [one, two] = more.sheets[0]!.pivots!;
  expect(more.pivotCaches![one!.cache!]).toMatchObject(cache);
  expect({ ...two, cache: '0' }).toEqual(pivot);
  expect(more.pivotCaches![two!.cache!]).toEqual(book.pivotCaches!['0']);
});

test('the number formats of kept tables get their new numbers', async () => {
  const book = await read(await xls.write!(bookWith(PIVOT))), [sheet] = book.sheets, grid = new GridBuilder();
  ['0.00000', '0.0000000'].forEach((number, row) => grid.cell(row, 20, { value: 1, format: { number } }));
  const other = await read(await xls.write!({ ...book, sheets: [{ ...sheet!, grid: grid.build() }] }));
  expect(other.sheets[0]!.pivots).toEqual(sheet!.pivots);
});

test('a password hides the data of pivot tables too', async () => {
  const plain = await xls.write!(bookWith(PIVOT)), file = await xls.write!(bookWith(PIVOT), { password: 'secret' });
  const has = (one: Uint8Array): boolean => new TextDecoder('latin1').decode(contentOf(one, `${CACHES}/0001`)).includes('Oslo');
  expect([plain, file].map(has)).toEqual([true, false]);
  const [open, opened] = [await read(plain), await read(file, 'secret')];
  expect(opened.pivotCaches).toEqual(open.pivotCaches);
  expect(opened.sheets[0]!.pivots).toEqual(open.sheets[0]!.pivots);
  expect(opened.pivotCaches!['0']!.records).toContain('<x:r>');
});

test('a table whose data is missing or cut off', async () => {
  const file = await xls.write!(bookWith(PIVOT)), workbook = contentOf(file, 'Workbook'), data = contentOf(file, `${CACHES}/0001`);
  const without = await xls.read!(writeCfb({ entries: [['Workbook', workbook]] }));
  expect(without.sheets[0]!.pivots).toMatchObject([{ name: 'Sums', rowFields: [0] }]);
  expect(without.pivotCaches!['0']).toMatchObject({ source: 'One!A1:D5', fields: [] });
  for (let length = 0; length < data.length; length += 7) {
    const caches = { entries: [['0001', data.subarray(0, length)]] } as const;
    const cut = await xls.read!(writeCfb({ entries: [['Workbook', workbook], [CACHES, caches]] }));
    expect(cut.sheets[0]!.pivots).toHaveLength(1);
    await xls.write!(cut);
  }
});

test('a table of nobody knows what is told about', async () => {
  const warnings: string[] = [];
  await xls.write!(bookWith({ cache: '7' }), { onWarning: ({ message }) => { warnings.push(message); } });
  expect(warnings).toEqual([expect.stringContaining('Pivot tables')]);
});

test('Excel 95 has shorter texts, and says less', () => {
  const context: Context = { biff: 5, text: inCodePage(1252), warn(message) { throw new Error(message); } };
  const long = (out: Writer, text: string): Writer => out.u16(text.length).latin(text);
  const field = (name: string, items: number, flags: number): TestRecord =>
    [RECORD.SXFDB, (out) => long(out.u16(flags).u16(0).u16(0).u16(items).u16(0).u16(0).u16(items), name)];
  const item = (text: string): TestRecord => [RECORD.SXString, (out) => long(out, text)];
  const number = (value: number): TestRecord => [RECORD.SXNum, (out) => out.f64(value)];
  const data = stream(
    [RECORD.SXDB, (out) => long(out.u32(2).u16(3).u16(0x11).u16(0xfff).u16(2).u16(2).u16(2).u16(1).u16(2), 'Me')],
    field('Müll', 2, 0x481), item('a'), item('é'), field('n', 0, 0x560),
    [RECORD.SXDBB, (out) => out.u8(1)], number(3), [RECORD.SXDBB, (out) => out.u8(0)], number(4), END,
  );
  const caches = readPivotCaches(stream(
    [RECORD.SXStreamID, (out) => out.u16(3)], [RECORD.SXVS, (out) => out.u16(1)],
    [RECORD.DConRef, (out) => string(out.u16(0).u16(2).u8(0).u8(1), '\x02Data')],
  ), (at) => (at === 3 ? data : undefined), context, false);
  expect(caches).toMatchObject({ 0: { source: 'Data!A1:B3', fields: [{ name: 'Müll', items: ['a', 'é'] }, { name: 'n' }] } });
  expect(caches['0']!.records).toContain('<x:r><x:x v="1"/><x:n v="3"/></x:r><x:r><x:x v="0"/><x:n v="4"/></x:r>');

  const line = (kind: number, count: number, at: number): number[] => [0, 0, kind, 0, count, 0, 0, 0, at, 0];
  const [table] = readPivotTables(stream(
    [RECORD.SxView, (out) => out.u16(3).u16(6).u16(1).u16(2).u16(3).u16(4).u16(2).u16(0).u16(0).u16(1).u16(0xffff).u16(2)
      .u16(1).u16(0).u16(0).u16(1).u16(3).u16(1).u16(0x20b).u16(1).u16(2).u16(4).latin('P1Data')],
    [RECORD.Sxvd, (out) => out.u16(1).u16(1).u16(1).u16(3).u16(0xffff)],
    [RECORD.SXVI, (out) => out.u16(0).u16(1).u16(0).u16(0xffff)], [RECORD.SXVI, (out) => out.u16(0).u16(0).u16(1).u16(0xffff)],
    [RECORD.SXVI, (out) => out.u16(1).u16(0).u16(0xffff).u16(0xffff)],
    [RECORD.Sxvd, (out) => out.u16(8).u16(0).u16(0).u16(0).u16(0xffff)],
    [RECORD.SxIvd, (out) => out.u16(0)],
    [RECORD.SXDI, (out) => out.u16(1).u16(1).u16(0).u16(0).u16(0).u16(0).u16(5).latin('Count')],
    [RECORD.SXLI, (out) => out.bytes([...line(0, 1, 0), ...line(0, 1, 1), ...line(13, 1, 0)])],
  ), { context, caches, code: () => undefined, differential: () => -1 });
  expect(table).toMatchObject({
    name: 'P1', range: 'B4:C7', cache: '0', rowFields: [0], dataFields: [{ field: 1, name: 'Count', function: 'count' }],
    fields: { Müll: { hidden: ['a'], layout: 'tabular' } },
    body: { rows: [{ items: ['a'] }, { items: ['é'] }, { kind: 'grand' }] },
  });
});
