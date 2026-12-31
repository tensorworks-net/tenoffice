// Whole workbooks as xlsb. What is in one is to be what an xlsx of the same workbook says, so that is what most tests ask.
import { expect, test } from 'vitest';
import type { Warning } from '../../core/document/document.ts';
import { Package } from '../../core/package/opc.ts';
import { paragraph, richText, run } from '../../core/text/text.ts';
import { DocumentError } from '../../core/error.ts';
import { createWorkbook } from '../create.ts';
import { GridBuilder } from '../grid.ts';
import type { Sheet, Workbook } from '../model.ts';
import { xlsx } from '../xlsx/index.ts';
import { xlsb } from './index.ts';
import { RECORD, Records, RecordWriter } from './records.ts';

const strict = { onWarning: ({ message, where }: Warning) => { throw new Error(`${message} ${where}`); } };
const again = async (workbook: Workbook): Promise<Workbook> => xlsb.read!(await xlsb.write!(workbook, strict), strict);
const asXlsx = async (workbook: Workbook): Promise<Workbook> => xlsx.read!(await xlsx.write!(workbook, strict), strict);
const book = (fill: (grid: GridBuilder) => void, rest: Partial<Sheet> = {}, more: Partial<Workbook> = {}): Workbook => {
  const grid = new GridBuilder();
  fill(grid);
  return { ...createWorkbook({ sheets: [{ ...rest, name: 'One', grid: grid.build() }, { name: 'Two' }] }), ...more };
};
const cellsOf = ({ sheets }: Workbook) =>
  sheets.map(({ grid }) => ({ cells: [...grid.cells()], rows: [...grid.rows()], columns: [...grid.columns()] }));

// Both ways, without where the binary parts were.
async function expectSame(workbook: Workbook): Promise<Workbook> {
  const [ours, theirs] = await Promise.all([again(workbook), asXlsx(workbook)]);
  const plain = ({ kept, sheets, ...rest }: Workbook) => ({ ...rest, sheets: sheets.map(({ grid, ...sheet }) => sheet) });
  expect(cellsOf(ours)).toEqual(cellsOf(theirs));
  expect(plain(ours)).toEqual(plain(theirs));
  return ours;
}
test('the XLSB cell limit never leaves an unpaired surrogate', async () => {
  const prefix = 'x'.repeat(32_766), warnings: string[] = [];
  const source = book((grid) => grid.cell(0, 0, { value: prefix + '😀' }));
  const data = await xlsb.write!(source, { onWarning: ({ message }) => warnings.push(message) });
  expect((await xlsb.read!(data)).sheets[0]!.grid.cell(0, 0)?.value).toBe(prefix);
  expect(warnings).toHaveLength(1);
});

const recordsOf = (file: Uint8Array, part: string): number[] => {
  const records = new Records(Package.read(file).data(part)!), found: number[] = [];
  while (records.move()) found.push(records.type);
  return found;
};

test('BrtWbProp keeps reserved bits clear and reads workbook settings at their Excel offsets', async () => {
  const part = '/xl/workbook.bin';
  const settings = (file: Package): Records => {
    const records = new Records(file.data(part)!);
    while (records.move()) if (records.type === 153) return records;
    throw new Error('Missing BrtWbProp');
  };
  const file = Package.read(await xlsb.write!(book(() => {}), strict));
  const input = settings(file);
  // Excel 16.0 build 20326 sets fShowInkAnnotation and fAutoCompressPictures.
  expect(input.reader().u32()).toBe(0x10020);
  const flags = 1 | 4 | 8 | 16 | 64 | 128 | 0x200 | 0x400 | 0x800 | 0x1000 | 0x4000 | 0x8000 | 0x40000;
  input.view.setUint32(input.at, flags, true);
  file.set(part, file.type(part), input.data);
  const loaded = await xlsb.read!(file.write(), strict);
  expect(loaded.calculation.date1904).toBe(true);
  for (const name of ['showBorderUnselectedTables', 'showInkAnnotation', 'saveExternalLinkValues', 'autoCompressPictures'])
    expect(loaded.extra).toContain(name + '="0"');
  for (const name of ['filterPrivacy', 'promptedSolutions', 'backupFile', 'hidePivotFieldList', 'publishItems', 'checkCompatibility', 'showPivotChartFilter', 'refreshAllConnections'])
    expect(loaded.extra).toContain(name + '="1"');
  expect(loaded.extra).toContain('updateLinks="always"');
  expect(loaded.extra).toContain('showObjects="none"');
  const output = settings(Package.read(await xlsb.write!(loaded, strict)));
  expect(output.reader().u32()).toBe(flags);
});

test('the short and full BrtWorkBookPr15 records both keep the chart tracking option', async () => {
  const part = '/xl/workbook.bin', extra = '<x:workbook><x:extLst><x:ext uri="{140A7094-0E35-4892-8432-C4D2E57EDEB5}">'
    + '<x15:workbookPr chartTrackingRefBase="1"/></x:ext></x:extLst></x:workbook>';
  const file = Package.read(await xlsb.write!(book(() => {}, {}, { extra }), strict));
  const records = new Records(file.data(part)!), compact = new RecordWriter();
  while (records.move()) {
    const data = records.data.subarray(records.at, records.end);
    compact.record(records.type, (out) => out.bytes(records.type === 2091 ? data.subarray(-1) : data));
  }
  expect((await xlsb.read!(file.write(), strict)).extra).toContain('chartTrackingRefBase="1"');
  file.set(part, file.type(part), compact.out.copy());
  expect((await xlsb.read!(file.write(), strict)).extra).toContain('chartTrackingRefBase="1"');
});

test('values of every kind, and how rows and columns are', async () => {
  const values = [1, 80.5, 1 / 3, -7, 1e300, 'text', 'žluťoučký', '', true, false, { error: '#N/A' }, 'text'] as const;
  await expectSame(book((grid) => {
    values.forEach((value, i) => grid.cell(i, i * 700, { value }));
    grid.cell(3, 0, { value: 3 });
    grid.rows(1, 2, { height: 30, custom: true });
    grid.rows(5, 3, { hidden: true, level: 2 });
    grid.rows(40, 2, { format: { font: { bold: true } }, collapsed: true, height: 21 });
    grid.rows(50, 2, { thickTop: true });
    grid.rows(52, 1, { thickBottom: true });
    grid.columns(1, 3, { width: 20, custom: true, format: { number: '0.0' } });
  }));
});

test('in a sheet that hides its rows, those that the file has show', async () => {
  const { sheets: [sheet] } = await again(book((grid) => grid.rows(1, 2, {}), { defaults: { rowHeight: 15, zeroHeight: true } }));
  expect([...sheet!.grid.rows()]).toEqual([[1, 2, { hidden: false }]]);
});

test('beside a tall column only empty rows need a separate record of their presence', async () => {
  const original = book((grid) => {
    grid.columns(2, 1, { format: { font: { size: 20 } } });
    grid.rows(1, 2, {});
    grid.cell(3, 0, { value: 'text' });
    grid.cell(3, 1, { value: 2 });
    grid.cell(4, 1, { formula: 'B4+1' });
    grid.rows(5, 1, {});
    grid.rows(7, 1, { hidden: true });
  });
  const { sheets: [sheet] } = await expectSame(original);
  expect([...sheet!.grid.rows()]).toEqual([[1, 2, { hidden: false }], [5, 1, { hidden: false }], [7, 1, { hidden: true }]]);
});

// One of the sheet hides that of the workbook.
const MINE = [{ name: 'mine', formula: 'One!$A$2' }, { name: 'mine', formula: 'One!$A$3', sheet: '1' }];
test('formulas', async () => {
  const formulas = [
    'A1+$B$2*2', 'SUM(A1:C3,5)', 'IF(A1>1,"yes","no")', 'Two!A1&"x"', 'SUM(One:Two!B2)', '-A1^2%', '{1,2;"a",TRUE}',
    'VLOOKUP(A1,$A:$B,2,FALSE)', 'IFERROR(A1,0)', '#REF!', 'Two!#REF!',
    'SUMIFS(A1:A5,B1:B5,">1")', 'CHOOSE(2,A1,B1,C1)', 'SQRT( A1 )', 'NETWORKDAYS(A1,B1)', 'OFFSET(A1,1,1):B5', 'total*2',
    'XLOOKUP(A1,B1:B5,C1:C5)', 'STDEV.S(A1:A5)', 'LET(x,A1,x*2)',
    'XFD1048576', 'SUM(Sales[Price])', 'Sales[[#Totals],[Price]]', '[1]Sheet9!A1', '[1]!rate', 'MyFunction(1)', '@A1:A9',
    'SUM(A1#)', 'LAMBDA(x,x+1)', 'CONVERT(1,"m","ft")', 'mine+[0]!mine',
  ];
  const tables: Sheet['tables'] = [
    { id: '4', name: 'Sales', range: 'K1:L4', totals: true, columns: [{ name: 'Name' }, { name: 'Price' }] },
  ];
  const workbook = book((grid) => {
    formulas.forEach((formula, i) => grid.cell(i, 5, { value: 0, formula }));
    grid.cell(1, 12, { value: 1, formula: 'Sales[@Price]' });
  }, { tables }, {
    names: [{ name: 'total', formula: 'One!$A$1' }, { name: 'here', formula: '!$A$1' }, ...MINE],
    externals: [{ target: 'other.xlsx', sheets: [{ name: 'Sheet1', cells: { A1: 5 } }] }],
  });
  const { sheets: [sheet], names, externals } = await again(workbook);
  expect(formulas.map((_, i) => sheet!.grid.cell(i, 5)?.formula)).toEqual(formulas);
  expect(sheet!.grid.cell(1, 12)?.formula).toBe('Sales[[#This Row],[Price]]');
  expect(names).toMatchObject([
    { name: 'total', formula: 'One!$A$1' }, { name: 'here', formula: '!$A$1' }, ...MINE, { name: 'MyFunction', macro: true, hidden: true },
  ]);
  expect(externals).toMatchObject([
    { target: 'other.xlsx', sheets: [{ name: 'Sheet1', cells: { A1: 5 } }, { name: 'Sheet9' }], names: [{ name: 'rate' }] },
  ]);
});

test('a formula without its result, results of every kind, arrays and data tables', async () => {
  await expectSame(book((grid) => {
    for (let i = 0; i < 3; i++) grid.cell(i, 0, { value: i, ...(i === 0 && { formula: 'B1:B3*2', array: 'A1:A3' }) });
    grid.cell(1, 4, { value: 5, formula: 'A1' });
    grid.cell(1, 5, { value: 5, table: { range: 'F2:G3', rowInput: 'A9', columnInput: 'A10' } });
    [undefined, 'a', '', true, { error: '#DIV/0!' } as const, 1.5].forEach((value, i) =>
      grid.cell(9, i, { formula: 'A1', ...(value !== undefined && { value }) }));
    grid.cell(12, 0, { value: 1, formula: 'SORT(B1:B3)', array: 'A13:A15', dynamic: true });
  }));
});

test('errors that came after the format are in the metadata, which is written as it was or anew', async () => {
  const errors = book((grid) => {
    grid.cell(0, 0, { value: { error: '#SPILL!' }, formula: 'B1:B3' });
    grid.cell(1, 0, { value: { error: '#CALC!' } });
    grid.cell(2, 0, { value: 1, formula: 'SORT(B1:B3)', array: 'A3:A5', dynamic: true });
  });
  const valuesOf = ({ sheets: [sheet] }: Workbook): unknown[] =>
    [...sheet!.grid.cells()].map(([, , { value, dynamic }]) => [value, dynamic]);
  const once = await again(errors);
  expect(valuesOf(once)).toEqual([[{ error: '#SPILL!' }, undefined], [{ error: '#CALC!' }, undefined], [1, true]]);
  expect(valuesOf(await again(once))).toEqual(valuesOf(once));
});

test('texts with fonts, and how they are pronounced', async () => {
  const extra = '<x:rPh sb="0" eb="2"><x:t>トウキョウ</x:t></x:rPh><x:phoneticPr fontId="0"/>';
  const { sheets: [sheet] } = await again(book((grid) => {
    grid.cell(0, 0, { value: richText([paragraph([run('plain '), run('bold', { bold: true, size: 9 })]), paragraph('next')]) });
    grid.cell(1, 0, { value: '東京', extra });
  }, { comments: [{ id: '1', cell: 'B2', author: 'Me', text: richText([paragraph([run('A note', { italic: true })])]) }] }));
  expect(sheet!.grid.cell(0, 0)?.value).toMatchObject({
    blocks: [
      { content: [{ text: 'plain ' }, { text: 'bold', props: { bold: true, size: 9 } }] }, { content: [{ text: 'next' }] },
    ],
  });
  expect(sheet!.grid.cell(1, 0)).toMatchObject({
    value: '東京', extra: expect.stringContaining('<x:rPh sb="0" eb="2"><x:t>トウキョウ</x:t></x:rPh>'),
  });
  expect(sheet!.comments).toMatchObject([
    { cell: 'B2', author: 'Me', text: { blocks: [{ content: [{ text: 'A note', props: { italic: true } }] }] } },
  ]);
});

test('formats, styles and conditions, validations and what else a sheet has', async () => {
  const bold = {
    font: { bold: true, color: { theme: 'accent1' as const, tint: 0.4 } }, number: '0.0000',
    align: { horizontal: 'center' as const, wrap: true },
  };
  await expectSame(book((grid) => {
    grid.cell(0, 0, { value: 1, format: bold });
    grid.cell(0, 1, {
      format: {
        fill: { type: 'pattern', pattern: 'solid', color: { rgb: 'FF0000' } },
        borders: { bottom: { style: 'double', color: { rgb: '123456' } } }, locked: false,
      },
    });
  }, {
    merges: ['A1:B2', 'D4:D9'], view: { frozenRows: 1, frozenColumns: 2, paneTopLeft: 'C2', zoom: 0.75, gridLines: false },
    tabColor: { rgb: 'FF0000' },
    links: [
      { range: 'A5', link: { url: 'https://example.org/', tooltip: 'there' } }, { range: 'A6', link: { anchor: 'Two!A1' } },
    ],
    validations: [
      { ranges: 'C1:C9', type: 'list', formulas: ['"a,b"'], allowBlank: true },
      {
        ranges: 'D1:D9 F1', type: 'whole', operator: 'between', formulas: ['1', 'D1+1'],
        error: { title: 'No', message: 'Not that' },
      },
      { ranges: 'E1', type: 'list', formulas: ['Two!$A$1:$A$3'] },
    ],
    conditions: [
      {
        ranges: 'A1:A9', priority: 1, format: { font: { bold: true } },
        rule: { type: 'cell', operator: 'greaterThan', formulas: ['B1'] },
      },
      {
        ranges: 'B1:B9', priority: 2, format: { fill: { type: 'pattern', pattern: 'solid', color: { rgb: '00FF00' } } },
        rule: { type: 'top', rank: 3 },
      },
      {
        ranges: 'C1:C9', priority: 3,
        rule: {
          type: 'scale',
          stops: [{ at: { type: 'min' }, color: { rgb: 'FF0000' } }, { at: { type: 'max' }, color: { rgb: '0000FF' } }],
        },
      },
    ],
    filter: { range: 'A1:B9', columns: { 0: { type: 'values', values: ['1', 'x'] } } },
    page: {
      landscape: true, margins: { left: 1, right: 1, top: 1, bottom: 1, header: 0.5, footer: 0.5 },
      headerFooter: { oddHeader: '&LLeft' }, rowBreaks: [5],
    },
    protection: { allowed: ['formatCells'] },
  }));
});

test('a list of choices that is too long for a formula stands in front of it', async () => {
  const list = `"${Array.from({ length: 60 }, (_, i) => `choice ${i}`).join(',')}"`;
  const file = await xlsb.write!(book(() => {}, { validations: [{ ranges: 'C1', type: 'list', formulas: [list] }] }), strict);
  expect(recordsOf(file, '/xl/worksheets/sheet1.bin')).toContain(RECORD.DValList);
  expect((await xlsb.read!(file)).sheets[0]!.validations![0]!.formulas).toEqual([list]);
});

test('sheets that are no worksheets, and macros', async () => {
  const kept = {
    format: 'xlsb',
    parts: {
      '/xl/vbaProject.bin': {
        type: 'application/vnd.ms-office.vbaProject', data: new Uint8Array([1, 2, 3]),
        from: { source: '/xl/workbook.xml', id: 'rId9', type: 'vbaProject' },
      },
    },
  };
  const workbook = book((grid) => grid.cell(0, 0, { formula: 'RETURN()', value: true }), { type: 'macro' }, { kept });
  const {
    sheets, kept: found,
  } = await again({ ...workbook, sheets: [workbook.sheets[0]!, { ...workbook.sheets[1]!, type: 'dialog' }] });
  expect(sheets.map(({ type }) => type)).toEqual(['macro', 'dialog']);
  expect(sheets[0]!.grid.cell(0, 0)?.formula).toBe('RETURN()');
  expect(Object.values(found?.parts ?? {}).some(({ type }) => type === 'application/vnd.ms-office.vbaProject')).toBe(true);
});

const DEFINITION =
  '<x:pivotCacheDefinition refreshedDate="45000.5" recordCount="2"><x:cacheSource type="worksheet">'
    + '<x:worksheetSource ref="A1:C3" sheet="One"/></x:cacheSource><x:cacheFields>'
    + '<x:cacheField name="Name" numFmtId="0"><x:sharedItems count="2"><x:s v="a"/>'
    + '<x:s v="b &amp; c"/></x:sharedItems></x:cacheField>'
    + '<x:cacheField name="On" numFmtId="14"><x:sharedItems containsSemiMixedTypes="0" containsNonDate="0" containsDate="1"'
    + ' containsString="0" minDate="2024-01-02T00:00:00" maxDate="2024-01-03T06:00:00"/></x:cacheField>'
    + '<x:cacheField name="Unit price" numFmtId="0"><x:sharedItems containsSemiMixedTypes="0" containsString="0"'
    + ' containsNumber="1" minValue="1.5" maxValue="2"/></x:cacheField>'
    + '<x:cacheField name="Twice" numFmtId="0" formula="\'Unit price\'*2+Name" databaseField="0"/>'
    + '</x:cacheFields></x:pivotCacheDefinition>';
const ROWS = '<x:r><x:x v="0"/><x:d v="2024-01-02T00:00:00"/><x:n v="1.5"/></x:r>'
  + '<x:r><x:x v="1"/><x:m/><x:n v="2"/></x:r>';

test('the data of a pivot table, with a field that is calculated', async () => {
  const fields = [
    { name: 'Name', items: ['a', 'b & c'] }, { name: 'On', number: 'm/d/yyyy' }, { name: 'Unit price' },
    { name: 'Twice', formula: "'Unit price'*2+Name" },
  ];
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const records = `<pivotCacheRecords xmlns="${main}" xmlns:x="${main}" count="2">${ROWS}</pivotCacheRecords>`;
  const {
    pivotCaches: { 1: cache } = {},
  } = await again(book(() => {}, {}, { pivotCaches: { 1: { source: 'One!A1:C3', fields, xml: DEFINITION, records } } }));
  for (const part of DEFINITION.match(/<x:(?:s|sharedItems|worksheetSource) [^>]*>/g)!) {
    expect(cache!.xml).toContain(part.split(' ')[0]);
  }
  expect(cache!.xml).toContain(`formula="'Unit price'*2+Name"`);
  expect(cache!.xml).toContain('minDate="2024-01-02T00:00:00" maxDate="2024-01-03T06:00:00"');
  expect(cache!.records).toContain(ROWS);
});

test('a password', async () => {
  const file = await xlsb.write!(book((grid) => grid.cell(0, 0, { value: 1 })), { password: 'secret' });
  await expect(xlsb.read!(file)).rejects.toMatchObject({ reason: 'password' });
  expect((await xlsb.read!(file, { password: 'secret' })).sheets[0]!.grid.cell(0, 0)?.value).toBe(1);
});

test('the length of a record takes as many bytes as it needs', () => {
  const out = new RecordWriter();
  const records = (out.record(1), out.record(700, (one) => one.zeros(300)), new Records(out.out.copy()));
  expect([
    records.move(), records.type, records.end - records.at, records.move(), records.type, records.end - records.at,
    records.move(),
  ]).toEqual([true, 1, 0, true, 700, 300, false]);
});

test('betas of Excel 2007 have a zero in front of the number of a sheet, and fewer flags of the calculation', async () => {
  const file = Package.read(await xlsb.write!(book((grid) => grid.cell(0, 0, { value: 3, formula: 'Two!A1' })), strict));
  const part = '/xl/workbook.bin', records = new Records(file.data(part)!), out = new RecordWriter();
  while (records.move()) {
    const data = records.data.slice(records.at, records.end);
    out.record(records.type, (to) => {
      if (records.type === RECORD.BundleSh) to.bytes(data.subarray(0, 4)).u32(0).bytes(data.subarray(4));
      else if (records.type === 157) to.bytes(data.subarray(0, -1));
      else to.bytes(data);
    });
  }
  file.set(part, file.type(part), out.out.copy());
  const { sheets } = await xlsb.read!(file.write(), strict);
  expect(sheets.map(({ name }) => name)).toEqual(['One', 'Two']);
  expect(sheets[0]!.grid.cell(0, 0)).toMatchObject({ value: 3, formula: 'Two!A1' });
});

// OnlyOffice does that.
test('columns count without the records that begin and end their list', async () => {
  const file = Package.read(await xlsb.write!(book((grid) => { grid.cell(0, 0, { value: 3 }); grid.columns(1, 3, { width: 20, custom: true }); }), strict));
  const part = '/xl/worksheets/sheet1.bin', records = new Records(file.data(part)!), out = new RecordWriter();
  while (records.move()) if (![390, 391].includes(records.type)) out.record(records.type, (to) => to.bytes(records.data.slice(records.at, records.end)));
  file.set(part, file.type(part), out.out.copy());
  const { sheets } = await xlsb.read!(file.write(), strict);
  expect([...sheets[0]!.grid.columns()]).toEqual([[1, 3, { width: 20, custom: true }]]);
});

test('any damage is a refusal or a warning', async () => {
  const file = Package.read(await xlsb.write!(book((grid) => {
    for (let i = 0; i < 40; i++) {
      grid.cell(i, i % 5, { value: `text ${i}`, ...(i % 3 === 0 && { formula: `SUM(A1:A${i + 1})&"x"` }) });
    }
    grid.cell(50, 0, { value: 5, formula: '[1]There!A1' });
  }, { merges: ['A1:B2'] }, { externals: [{ target: 'other.xlsx', sheets: [{ name: 'There', cells: { A1: 5, B1: 'x' } }] }] })));
  const parts = ['workbook', 'worksheets/sheet1', 'styles', 'sharedStrings', 'externalLinks/externalLink1'];
  let seed = 7;
  const next = (most: number): number => (seed = (seed * 48271) % 0x7fffffff) % most;
  for (let round = 0; round < 60; round++) {
    const broken = Package.read(file.write());
    for (const part of parts.map((name) => `/xl/${name}.bin`)) {
      const data = broken.data(part)!.slice();
      for (let i = 0; i < 3; i++) data[next(data.length)] = next(256);
      broken.set(part, broken.type(part), round % 4 ? data : data.slice(0, next(data.length)));
    }
    try {
      await xlsb.read!(broken.write());
    } catch (error) {
      if (!(error instanceof DocumentError)) throw error;
    }
  }
});
