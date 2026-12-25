import { expect, test } from 'vitest';
import type { CellFormat, PageSetup, Sheet, Workbook } from '../model.ts';
import { createWorkbook } from '../create.ts';
import { gridOf } from '../grid.ts';
import type { Warning } from '../../core/document/document.ts';
import { Package } from '../../core/package/opc.ts';
import { xlsx } from './index.ts';

const DOT = { type: 'image/png', data: Uint8Array.of(0x89, 0x50, 0x4e, 0x47) };
const fileOf = async (book: Workbook): Promise<Package> => Package.read(await xlsx.write!(book));
const textOf = (file: Package, part: string): string => new TextDecoder().decode(file.data(part));
const again = async (book: Workbook): Promise<Workbook> => xlsx.read!(await xlsx.write!(book));
const bookOf = (sheet: Partial<Sheet>, rest: Partial<Workbook> = {}): Workbook => ({
  ...createWorkbook({ sheets: [{ name: 'S', ...sheet }] }),
  ...rest,
});

test('boxes to tick, of cells and of the columns of a table', async () => {
  const format: CellFormat = { checkbox: true }, columns = [{ name: 'a', formats: { data: format } }];
  const book = bookOf({
    grid: gridOf({
      cells: [
        [0, 0, { value: 'a' }],
        [1, 0, { value: true, format }],
      ],
    }),
    tables: [{ id: '1', name: 'T', range: 'A1:A2', columns }],
  });
  const [sheet] = (await again(book)).sheets;
  expect(sheet!.grid.cell(1, 0)).toEqual({ value: true, format });
  expect(sheet!.tables![0]!.columns).toEqual(columns);
  expect(textOf(await fileOf(book), '/xl/featurePropertyBag/featurePropertyBag.xml')).toContain(
    '<bag type="XFComplement"><bagId k="XFControls">1</bagId></bag><bag type="XFComplements" extRef="XFComplementsMapperExtRef">',
  );
  expect((await fileOf(bookOf({}))).names.join()).not.toContain('featureProperty');
});

test('pictures of headers, with what else is said of them', async () => {
  const pictures = {
    LH: { media: 'dot', width: 24, height: 12.5 },
    RFFIRST: { media: 'dot', width: 5, height: 5, extra: '<v:shape><v:imagedata o:title="logo" gain="19661f"/></v:shape>' },
  };
  const page: PageSetup = { headerFooter: { oddHeader: '&L&G', firstFooter: '&R&G', differentFirst: true, pictures } };
  const now = (await again(bookOf({ page }, { media: { dot: DOT } }))).sheets[0]!.page!.headerFooter!;
  expect(now).toMatchObject({
    oddHeader: '&L&G',
    pictures: {
      LH: { width: 24, height: 12.5 },
      RFFIRST: { width: 5, height: 5, extra: expect.stringContaining('gain="19661f"') },
    },
  });
  expect(now.pictures!['LH']).not.toHaveProperty('extra');
});

test('the pictures of headers and the boxes of notes have parts of their own', async () => {
  const comments = [
    { id: '1', cell: 'A1', text: { blocks: [{ type: 'paragraph' as const, props: {}, content: [{ text: 'n', props: {} }] }] } },
  ];
  const book = await again(
    bookOf(
      { comments, page: { headerFooter: { oddHeader: '&G', pictures: { CH: { media: 'dot', width: 9, height: 9 } } } } },
      { media: { dot: DOT } },
    ),
  );
  expect(book.sheets[0]).toMatchObject({
    comments: [{ cell: 'A1' }],
    page: { headerFooter: { pictures: { CH: { width: 9 } } } },
  });
});

test('a pivot table without XML is written for others to work out', async () => {
  const data = gridOf({
    cells: [
      [0, 0, { value: 'Who' }],
      [0, 1, { value: 'N' }],
      [1, 0, { value: 'x' }],
      [1, 1, { value: 5 }],
    ],
  });
  const pivot = {
    name: 'P', range: 'D1:E3', cache: '0', rowFields: [0],
    dataFields: [
      { field: 1, function: 'max' },
      { field: 1, name: 'N' },
    ],
  };
  const book = bookOf({ grid: data, pivots: [pivot] }, { pivotCaches: { 0: { source: 'S!A1:B2', fields: [] } } }),
    file = await fileOf(book);
  const table = textOf(file, '/xl/pivotTables/pivotTable1.xml'),
    cache = textOf(file, '/xl/pivotCache/pivotCacheDefinition0.xml');
  expect(cache).toContain('refreshOnLoad="1"');
  expect(cache).toContain(
    '<worksheetSource ref="A1:B2" sheet="S"/></cacheSource><cacheFields count="2"><cacheField name="Who" numFmtId="0">',
  ); // names from the cells
  expect(table).toContain('<colFields count="1"><field x="-2"/></colFields>');
  expect(table).toContain(
    '<dataField name="Max of N" fld="1" subtotal="max" baseField="0" baseItem="0"/><dataField name="N" fld="1"',
  );
  expect((await xlsx.read!(file.write())).sheets[0]!.pivots).toMatchObject([
    { name: 'P', range: 'D1:F3', rowFields: [0], columnFields: [-2] }, // worked out by the reader
  ]);
});

test('number formats of pivot tables stay the same ones, whatever number they get', async () => {
  const pivot = {
    name: 'P', range: 'D1:E3', cache: '0', rowFields: [0],
    dataFields: [{ field: 1, name: 'N', number: '0.0 "of"' }],
  };
  const book = await again(
      bookOf({ pivots: [pivot] }, { pivotCaches: { 0: { source: 'S!A1:B2', fields: [{ name: 'Who' }, { name: 'n' }] } } }),
    ),
    [sheet] = book.sheets;
  expect(sheet!.pivots![0]!.xml).toContain('numFmtId="|0.0 &quot;of&quot;"');
  const cells = [0, 1].map((row): [number, number, object] => [row, 9, { value: 1, format: { number: `0.0${row}0` } }]);
  const other = await again({ ...book, sheets: [{ ...sheet!, grid: gridOf({ cells }) }] });
  expect(other.sheets[0]!.pivots![0]!.dataFields![0]!.number).toBe('0.0 "of"');
});

test('a pivot table of who knows what is told about', async () => {
  const warnings: string[] = [];
  await xlsx.write!(bookOf({ pivots: [{ name: 'P', range: 'A1:B2' }] }), { onWarning: ({ message }) => warnings.push(message) });
  expect(warnings).toEqual([expect.stringContaining('pivot table P')]);
});

test('newer errors of formulas, beside what spills', async () => {
  const cells: [number, number, object][] = [
    [0, 0, { value: 1, formula: 'SEQUENCE(2)', array: 'A1:A2', dynamic: true }],
    [0, 1, { value: { error: '#SPILL!' }, formula: 'A1#' }],
    [0, 2, { value: { error: '#CALC!' }, formula: 'B1' }],
  ];
  const book = await again(bookOf({ grid: gridOf({ cells }) })),
    valuesOf = ({ sheets: [sheet] }: Workbook) => [...sheet!.grid.cells()].map(([, , { value }]) => value);
  expect(valuesOf(book)).toEqual([1, { error: '#SPILL!' }, { error: '#CALC!' }]);
  expect(book.sheets[0]!.grid.cell(0, 0)?.dynamic).toBe(true);
  expect(valuesOf(await again(book))).toEqual(valuesOf(book));
});

test('a cell that is no error any more is not marked as one', async () => {
  const book = await again(bookOf({ grid: gridOf({ cells: [[0, 0, { value: { error: '#SPILL!' }, formula: 'A2#' }]] }) })),
    [sheet] = book.sheets;
  const changed = {
    ...book,
    sheets: [{ ...sheet!, grid: gridOf({ cells: [[0, 0, { ...sheet!.grid.cell(0, 0), value: 7 }]] }) }],
  };
  expect(textOf(await fileOf(changed), '/xl/worksheets/sheet1.xml')).toContain(
    '<c r="A1"><f>_xlfn.ANCHORARRAY(A2)</f><v>7</v></c>',
  );
});

test('kept elements that lead nowhere are not written, nor what is empty without them', async () => {
  const extra =
    '<x:worksheet><x:phoneticPr fontId="1"/><x:controls><x:control shapeId="1025" r:id="" name="A"/></x:controls></x:worksheet>';
  const sheet = textOf(await fileOf(bookOf({ extra })), '/xl/worksheets/sheet1.xml');
  expect(sheet).toContain('<phoneticPr fontId="1"/>');
  expect(sheet).not.toContain('control');
  const warnings: Warning[] = [];
  await xlsx.write!(bookOf({ extra }), { onWarning: (warning) => warnings.push(warning) });
  expect(warnings).toEqual([{ message: expect.stringContaining('x:control'), where: '/xl/worksheets/sheet1.xml' }]);
});

test('a page whose printer is gone keeps what else is said of it', async () => {
  const extra = (id: string) => `<x:worksheet><x:pageSetup verticalDpi="0" r:id="${id}"/></x:worksheet>`;
  for (const id of ['', 'printerSettings|/xl/printerSettings/printerSettings1.bin'])
    expect(textOf(await fileOf(bookOf({ extra: extra(id) })), '/xl/worksheets/sheet1.xml')).toContain('<pageSetup verticalDpi="0"/>');
});

test('a picture that a kept part has too is there once', async () => {
  const image = '/xl/media/image1.png';
  const parts = {
    [image]: DOT,
    '/xl/webextensions/a.xml': {
      type: 'application/vnd.ms-office.webextension+xml',
      data: new TextEncoder().encode('<a/>'),
      relationships: [{ id: 'rId1', type: 'image', target: image }],
    },
  };
  const book = bookOf({ background: 'image1.png' }, { media: { 'image1.png': { ...DOT, name: image } }, kept: { format: 'xlsx', parts } });
  expect((await fileOf(book)).names.filter((name) => name.includes('media'))).toEqual([image]);
  const other = { ...book, media: { 'image1.png': { ...DOT, data: Uint8Array.of(1), name: image } } }; // another picture by its name
  expect((await fileOf(other)).names.filter((name) => name.includes('media'))).toEqual([image, '/xl/media/image2.png']);
});

test('another workbook of which a sheet was not found', async () => {
  const externals: Workbook['externals'] = [{ target: 'other.xlsx', sheets: [{ name: 'There', cells: { B2: 5 } }, { name: 'Gone', cells: { A1: 'x' }, lost: true }] }];
  expect((await again(bookOf({ grid: gridOf({ cells: [[0, 0, { value: 5, formula: '[1]There!B2' }]] }) }, { externals }))).externals).toEqual(externals);
});

test('a data table whose input cells were deleted', async () => {
  const cells = [{ range: 'B2:C3', rowInput: '#REF!', columnInput: 'A9' }, { range: 'B6:B7', columnInput: '#REF!' }, { range: 'B10:C10', rowInput: 'A1' }];
  const book = bookOf({ grid: gridOf({ cells: cells.map((table, i) => [1 + i * 4, 1, { table, value: 1 }]) }) });
  expect([...(await again(book)).sheets[0]!.grid.cells()].map(([, , { table }]) => table)).toEqual(cells);
  expect(textOf(await fileOf(book), '/xl/worksheets/sheet1.xml')).toContain('dt2D="1" dtr="1" del1="1" r1="A1" r2="A9"');
});
