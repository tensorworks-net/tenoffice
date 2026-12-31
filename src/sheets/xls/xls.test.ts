// Whole workbooks, written as Excel 97 files and read again: one test for each thing that was once wrong or is easily so.
import { expect, test } from 'vitest';
import { createChart } from '../../core/chart/create.ts';
import type { Chart } from '../../core/chart/model.ts';
import { isCfb, readCfb, readStream, writeCfb } from '../../core/package/cfb.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { shownBy } from '../../core/drawing/object-charts.ts';
import { encodePng } from '../../core/image/png.ts';
import { isRichText, paragraph, plainText, richText, run } from '../../core/text/text.ts';
import { readChartObject } from '../../core/ole/chart/object.ts';
import { C, TITLE } from '../../core/ole/chart/records.ts';
import { DELETED } from '../../core/ole/chart/titles.ts';
import { DocumentError } from '../../core/error.ts';
import { createWorkbook } from '../create.ts';
import type { KeptPart } from '../../core/document/document.ts';
import { GridBuilder, MAX_COLUMNS } from '../grid.ts';
import { cellName } from '../refs.ts';
import type { CellFont, ConditionalFormat, Sheet, Workbook } from '../model.ts';
import { strictXls } from '../../../test/strict/xls.ts';
import { xls } from './index.ts';
import { xlsb } from '../xlsb/index.ts';
import { xlsm, xlsx } from '../xlsx/index.ts';
import { keptRecords, Qsif, Qsir, renumberFont, withFont } from './kept.ts';
import { RecordKeeper } from './read/kept.ts';
import { codeNameOf, codeNameXml, MACROS, macrosOf, macroSignatureOf } from './macros.ts';
import { GLOBALS, RECORD, Records, RecordWriter, WORKSHEET, writeBof } from '../../core/ole/biff/records.ts';
import { UNICODE } from '../../core/ole/biff/text.ts';

// Written and read again; what is written has to be as the specification demands.
const again = async (workbook: Workbook): Promise<Workbook> => {
  const file = await xls.write!(workbook);
  expect(strictXls(file)).toEqual([]);
  return xls.read!(file, { onWarning: ({ message }) => { throw new Error(message); } });
};
const book = (fill: (grid: GridBuilder) => void, rest: Partial<Sheet> = {}, more: Partial<Workbook> = {}): Workbook => {
  const grid = new GridBuilder();
  fill(grid);
  return { ...createWorkbook({ sheets: [{ ...rest, name: 'One', grid: grid.build() }, { name: 'Two' }] }), ...more };
};
const sheetAgain = async (...parts: Parameters<typeof book>): Promise<Sheet> => (await again(book(...parts))).sheets[0]!;
const recordsOf = (file: Uint8Array): number[] => {
  const records = new Records(readStream(readCfb(file), 'Workbook')!), found: number[] = [];
  while (records.move()) found.push(records.type);
  return found;
};

test('an untouched XLS keeps Excel’s RecalcId, but a newly edited workbook cannot reuse it', async () => {
  const source = new RecordWriter(), version = 0xeea35; // Excel 16.0 build 20326
  writeBof(source, GLOBALS);
  const offset = source.out.length + 4;
  source.record(RECORD.BoundSheet, (out) => out.u32(0).u16(0).u8(3).u8(0).latin('One'));
  source.record(RECORD.RecalcId, (out) => out.u16(RECORD.RecalcId).u16(0).u32(version));
  source.record(RECORD.EOF);
  source.out.setU32(offset, source.out.length);
  writeBof(source, WORKSHEET);
  source.record(RECORD.EOF);
  const loaded = await xls.read!(source.out.copy());
  const file = await xls.write!(loaded);
  expect(strictXls(file)).toEqual([]);
  const records = new Records(readStream(readCfb(file), 'Workbook')!), ids = [];
  while (records.move()) if (records.type === RECORD.RecalcId) ids.push(records.reader().skip(4).u32());
  expect(ids).toEqual([version]);
  const sheet = loaded.sheets[0]!;
  const edited = { ...loaded, sheets: [{ ...sheet, grid: sheet.grid.edited({ cells: [[0, 0, { value: 5 }]] }) }] };
  expect(recordsOf(await xls.write!(edited))).not.toContain(RECORD.RecalcId);
});

test('values of every kind', async () => {
  const values = [1, 80.5, 1 / 3, -7, 1e300, 'text', 'žluťoučký', '', true, false, { error: '#N/A' }] as const;
  const { grid } = await sheetAgain((grid) => values.forEach((value, i) => grid.cell(i, 0, { value })));
  expect(values.map((_, i) => grid.cell(i, 0)?.value)).toEqual(values.map((value) => value));
});

test('more than 32,767 external rows and long Unicode rows keep the cache sign and every cell', async () => {
  // Excel 16.0 build 20326 reads both XCT blocks for the same sheet with link updates disabled.
  const cells = Object.fromEntries(Array.from({ length: 33_000 }, (_, i) => ['A' + (i + 1), i + 1]));
  const text = Object.fromEntries(Array.from({ length: 255 }, (_, i) => [cellName(0, i + 1), 'ř'.repeat(250) + i]));
  const cached = { ...cells, ...text };
  const sheets = [{ name: 'Found', cells: cached }, { name: 'Missing', cells: cached, lost: true }];
  const data = await xls.write!(book(() => {}, {}, { externals: [{ target: 'source.xls', sheets }] }));
  const records = new Records(readStream(readCfb(data), 'Workbook')!), counts = [];
  let remaining = 0;
  while (records.move() && records.type !== RECORD.EOF) {
    if (records.type === RECORD.XCT) {
      expect(remaining).toBe(0);
      const n = records.reader().i16();
      counts.push(n);
      remaining = Math.abs(n);
    } else if (records.type === RECORD.CRN) remaining--;
  }
  expect(remaining).toBe(0);
  expect(counts).toEqual([32767, 248, -32767, -248]);
  const copy = await xls.read!(data);
  expect(copy.externals?.[0]?.sheets.map(({ lost }) => lost)).toEqual([undefined, true]);
  for (const sheet of copy.externals![0]!.sheets) {
    expect(Object.keys(sheet.cells)).toHaveLength(33_255);
    expect(sheet.cells.A1).toBe(1);
    expect(sheet.cells.A32767).toBe(32767);
    expect(sheet.cells.A32768).toBe(32768);
    expect(sheet.cells.A33000).toBe(33000);
    expect(sheet.cells.IV1).toBe('ř'.repeat(250) + 254);
  }
});

test('texts longer than a record, in both widths', async () => {
  const texts = ['a'.repeat(20_000), 'ř'.repeat(9_000), 'b'];
  const { grid } = await sheetAgain((grid) => texts.forEach((value, i) => grid.cell(i, 0, { value })));
  expect(texts.map((_, i) => grid.cell(i, 0)?.value)).toEqual(texts);
});

test('a formula marked for recalculation keeps its empty cached string distinct from no cache', async () => {
  // Excel 97 EUSES Option1.xls and VBFns.xls use an explicit String even for empty results.
  const extra = '<x:c ca="1"/>';
  const original = book((grid) => {
    grid.cell(0, 0, { formula: 'IF(B1,42,"")', value: '', extra });
    grid.cell(1, 0, { formula: 'IF(B1,42,"")', value: '' });
    grid.cell(2, 0, { formula: 'IF(B1,42,"")' });
    grid.cell(3, 0, { formula: 'IF(B1,42,"")', value: '', extra, array: 'A4' });
  });
  const saved = await again(original), { grid } = saved.sheets[0]!;
  expect([0, 1, 2, 3].map((row) => grid.cell(row, 0)?.value)).toEqual(['', '', undefined, '']);
  expect([0, 1, 2, 3].map((row) => grid.cell(row, 0)?.extra)).toEqual([extra, undefined, undefined, extra]);
  expect(recordsOf(await xls.write!(saved)).filter((id) => id === RECORD.String)).toHaveLength(2);
});

test('a cached string starts every Continue with its width and does not split a character', async () => {
  const texts = ['x'.repeat(8221), 'ÿ'.repeat(8222), '中'.repeat(4111), 'x' + '😀'.repeat(16_383)];
  const { grid } = await sheetAgain((grid) => texts.forEach((value, i) => {
    grid.cell(i, 0, { value });
    grid.cell(i, 1, { value, formula: 'A' + (i + 1) });
  }));
  for (const column of [0, 1]) expect(texts.map((_, i) => grid.cell(i, column)?.value)).toEqual(texts);
});

test('a cell and a cached formula result over the limit stop before a surrogate pair and warn once per sheet', async () => {
  const prefix = 'a'.repeat(32_766), value = prefix + '😀', warnings: string[] = [];
  const file = await xls.write!(book((grid) => {
    grid.cell(0, 0, { value });
    grid.cell(0, 1, { value, formula: 'A1' });
    grid.cell(0, 2, { value: richText([paragraph([run(prefix), run('😀', { bold: true })])]) });
  }), { onWarning: ({ where, message }) => warnings.push(where + ' ' + message) });
  expect(warnings).toEqual([expect.stringMatching(/^One .*32,767.*: 3$/)]);
  expect(strictXls(file)).toEqual([]);
  const { grid } = (await xls.read!(file)).sheets[0]!;
  for (const column of [0, 1, 2]) expect(grid.cell(0, column)?.value).toBe(prefix);
});

test('how a text is pronounced', async () => {
  const extra = '<x:rPh sb="0" eb="2"><x:t>トウキョウ</x:t></x:rPh><x:phoneticPr fontId="0"/>';
  const { grid } = await sheetAgain((grid) => grid.cell(0, 0, { value: '東京', extra }));
  expect(grid.cell(0, 0)).toMatchObject({
    value: '東京', extra: expect.stringContaining('<x:rPh sb="0" eb="2"><x:t>トウキョウ</x:t></x:rPh>'),
  });
});

test('formulas', async () => {
  const formulas = [
    'A1+$B$2*2', 'SUM(A1:C3,5)', 'IF(A1>1,"yes","no")', 'Two!A1&"x"', 'SUM(One:Two!B2)', '-A1^2%', '{1,2;"a",TRUE}',
    'VLOOKUP(A1,$A:$B,2,FALSE)', 'IFERROR(A1,0)', '#REF!', 'Two!#REF!',
    'SUMIFS(A1:A5,B1:B5,">1")', 'CHOOSE(2,A1,B1,C1)', 'SQRT( A1 )', 'NETWORKDAYS(A1,B1)', 'OFFSET(A1,1,1):B5', 'total*2',
    'mine+[0]!mine', 'CONVERT(1,"m","ft")',
  ];
  // one of the sheet hides that of the workbook
  const names = [
    { name: 'total', formula: 'One!$A$1' }, { name: 'mine', formula: 'One!$A$2' },
    { name: 'mine', formula: 'One!$A$3', sheet: '1' },
  ];
  const {
    grid,
  } = (await again(book((grid) => formulas.forEach((formula, i) => grid.cell(i, 5, { value: 0, formula })), {}, {
    names,
  }))).sheets[0]!;
  expect(formulas.map((_, i) => grid.cell(i, 5)?.formula)).toEqual(formulas);
});

test('a missing function keeps its arguments and its reference error in binary workbooks', async () => {
  const formulas = ['#REF!(SUM(A1:A2))', '#REF!(A1,1,2)', 'IFERROR(#REF!(A1),"none")'];
  const source = book((grid) => formulas.forEach((formula, row) => grid.cell(row, 1, { formula })));
  for (const format of [xls, xlsb]) {
    const bytes = await format.write!(source);
    const { grid } = (await format.read!(bytes)).sheets[0]!;
    expect(formulas.map((_, row) => grid.cell(row, 1)?.formula)).toEqual(formulas);
    if (format === xls) {
      expect(strictXls(bytes)).toEqual([]);
      // Excel 2021 writes a PtgRefErr as the first argument of a user-defined function.
      const stream = readStream(readCfb(bytes), 'Workbook')!;
      expect(Buffer.from(stream).includes(Buffer.from('2a00000000250000010000c000c0191000004202ff00', 'hex'))).toBe(true);
    }
  }
});

test('a formula without a result has none after saving either', async () => {
  const { grid } = (await again(book((grid) => ['A2', '""'].forEach((formula, i) => grid.cell(0, i, { formula, ...(i && { value: '' }) }))))).sheets[0]!;
  expect([grid.cell(0, 0), grid.cell(0, 1)]).toEqual([{ formula: 'A2' }, { formula: '""', value: '' }]);
});

test('a name that means the sheet it is used in', async () => {
  const names = [{ name: 'here', formula: 'SUM(!$A$1:$B$2)+One!$A$1' }];
  expect((await again(book(() => {}, {}, { names }))).names).toMatchObject(names);
});

test('names that have become cells since, and names that nobody defined', async () => {
  const {
    names,
  } = await again(book(() => {}, {}, { names: [{ name: 'TAX2024', formula: 'One!$A$1' }, { name: 'nothing', formula: '' }] }));
  expect(names).toMatchObject([{ name: '_TAX2024', formula: 'One!$A$1' }, { name: 'nothing', formula: '#NAME?' }]);
});

test('if the name with a line in front is there too, it gets another one', async () => {
  const names = ['_ALL19', '__all19', 'all19'].map((name, i) => ({ name, formula: `One!$A$${i + 1}` }));
  expect((await again(book(() => {}, {}, { names }))).names).toMatchObject([...names.slice(0, 2), { name: '___all19', formula: 'One!$A$3' }]);
});

test('a function of an add-in is known also if the file spells it small, as Gnumeric does', async () => {
  const file = await xls.write!(book((grid) => grid.cell(0, 0, { formula: 'EDATE(A2,1)', value: 1 })));
  const at = Buffer.from(file).indexOf('EDATE');
  expect(at).toBeGreaterThan(0);
  file.set(Buffer.from('edate'), at);
  const read = await xls.read!(file);
  expect(read.sheets[0]!.grid.cell(0, 0)?.formula).toBe('EDATE(A2,1)');
  expect((await again(read)).names).toEqual([]);
});

test('names of other workbooks and items of programs can be called like a cell, which the file says without a mark', async () => {
  const externals = [
    { target: 'Taxes.xls', sheets: [{ name: 'Rates', cells: {} }], names: [{ name: '_xlbgnm.TAX2024', formula: 'Rates!$B$3' }, { name: 'Total', formula: 'Rates!$B$4' }] },
    { target: 'cmd|/c calc.exe', kind: 'dde', sheets: [], names: [{ name: '_xlbgnm.A1' }] },
  ] as const, formulas = ['[1]!_xlbgnm.TAX2024*2', '[1]!Total', '[2]!_xlbgnm.A1'];
  const file = await xls.write!(book((grid) => formulas.forEach((formula, row) => grid.cell(row, 0, { formula, value: 1 })), {}, { externals }));
  expect(strictXls(file)).toEqual([]);
  const records = new Records(readStream(readCfb(file), 'Workbook')!), names: string[] = [];
  while (records.move()) if (records.type === RECORD.ExternName) names.push(UNICODE.short(records.reader().skip(6)));
  expect(names).toEqual(['TAX2024', 'Total', 'A1']);
  const { externals: found, sheets: [sheet] } = await xls.read!(file);
  expect(found).toMatchObject(externals.map(({ target, names }) => ({ target, names })));
  expect(formulas.map((_, row) => sheet!.grid.cell(row, 0)?.formula)).toEqual(formulas);
});

test('names of macros say what kind of macro it is, in every format', async () => {
  const kind = (attributes: string): string => `<x:definedName ${attributes}/>`;
  const names = [
    { name: 'Go', formula: '#NAME?', hidden: true, macro: true, extra: kind('vbProcedure="1"') },
    { name: 'Sum_up', formula: '#NAME?', macro: true, extra: kind('function="1" vbProcedure="1" functionGroupId="14"') },
    { name: 'Old', formula: 'One!$A$1', macro: true, extra: kind('xlm="1" shortcutKey="M"') },
  ];
  let workbook = book((grid) => grid.cell(0, 0, { value: 1 }), {}, { names });
  for (const { write, read } of [xls, xlsm, xlsb, xls]) {
    workbook = await read!(await write!(workbook));
    expect(workbook.names).toEqual(names);
  }
  const plain = names.map(({ extra, ...name }) => name);       // as somebody makes them who knows nothing of kinds
  expect((await again(book(() => {}, {}, { names: plain }))).names.map(({ extra }) => extra)).toEqual([
    kind('function="1" vbProcedure="1"'), kind('function="1" vbProcedure="1"'), kind('function="1" xlm="1"'),
  ]);
});

test('array formulas and data tables', async () => {
  const { grid } = await sheetAgain((grid) => {
    for (let i = 0; i < 3; i++) grid.cell(i, 0, { value: i, ...(i === 0 && { formula: 'B1:B3*2', array: 'A1:A3' }) });
    grid.cell(1, 5, { value: 5, table: { range: 'F2:G3', rowInput: 'A9', columnInput: 'A10' } });
  });
  expect(grid.cell(0, 0)).toMatchObject({ formula: 'B1:B3*2', array: 'A1:A3' });
  expect(grid.cell(1, 5)?.table).toMatchObject({ range: 'F2:G3', rowInput: 'A9', columnInput: 'A10' });
});

test('formats, with colors of the theme', async () => {
  const format = {
    font: { bold: true, size: 14, color: { theme: 'accent1' as const } }, number: '0.0000',
    align: { horizontal: 'center' as const, wrap: true },
    fill: { type: 'pattern' as const, pattern: 'solid', color: { theme: 'accent2' as const } },
    borders: { bottom: { style: 'double' as const, color: { rgb: '123456' } } },
  };
  expect((await sheetAgain((grid) => grid.cell(0, 0, { value: 1, format }))).grid.cell(0, 0)?.format).toMatchObject(format);
});

// Access writes 32, and Excel shows such a file. In what is said a second time of a style it refuses all but these few.
test('the family of a font is as Windows says it in some files, and a style has none that Excel does not know', async () => {
  const styles = (family: number) => ({ styles: { Normal: { builtin: 0, format: { font: { font: { latin: 'Arial' }, size: 10, family } } } }, sheets: [{ name: 'One', rows: [[1]] }] });
  const families = async (family: number) => [(await xls.read!(await xls.write!(createWorkbook(styles(family))))).styles.Normal!.format.font?.family, strictXls(await xls.write!(createWorkbook(styles(family))))];
  expect(await Promise.all([2, 14, 32].map(families))).toEqual([[2, []], [14, []], [2, []]]);
});
test('rich text says of each part what it is', async () => {
  const value = richText([paragraph([run('plain '), run('bold', { bold: true })])]);
  const found = (await sheetAgain((grid) => grid.cell(0, 0, { value }))).grid.cell(0, 0)?.value;
  expect(typeof found === 'object' && isRichText(found) && found.blocks[0]).toMatchObject({
    content: [{ text: 'plain ' }, { text: 'bold', props: { bold: true } }],
  });
});

test('what a sheet has beside its cells', async () => {
  const rest: Partial<Sheet> = {
    merges: ['A1:B2', 'D4:D9'], view: { frozenRows: 1, frozenColumns: 2, zoom: 0.75, gridLines: false },
    tabColor: { rgb: 'FF0000' },
    links: [
      { range: 'A5', link: { url: 'https://example.org/', tooltip: 'there' }, text: 'Example' }, { range: 'A6', link: { anchor: 'Two!A1' } },
    ],
    comments: [{ id: 'note1', cell: 'B2', author: 'Me', text: richText('A note') }],
    validations: [{ ranges: 'C1:C9', type: 'list', formulas: ['"a,b"'], allowBlank: true }],
    conditions: [
      {
        ranges: 'A1:A9', priority: 1, format: { font: { bold: true } },
        rule: { type: 'cell', operator: 'greaterThan', formulas: ['5'] },
      },
    ],
  };
  const sheet = await sheetAgain((grid) => grid.cell(0, 0, { value: 1 }), rest);
  expect(sheet).toMatchObject({
    merges: rest.merges, view: rest.view, tabColor: rest.tabColor, links: rest.links,
    validations: [{ ranges: 'C1:C9', type: 'list', formulas: ['"a,b"'] }],
  });
  expect(sheet.comments).toMatchObject([{ cell: 'B2', author: 'Me' }]);
  expect(sheet.conditions).toMatchObject([{ ranges: 'A1:A9', rule: { type: 'cell', formulas: ['5'] } }]);
});

test('more than three rules for the same cells', async () => {
  const conditions: ConditionalFormat[] = [1, 2, 3, 4, 5].map((value) => ({
    ranges: 'A1:B9', priority: value, stop: true, rule: { type: 'cell', operator: 'equal', formulas: [String(value)] },
  }));
  const parts = [() => undefined, { conditions }] as const, all = recordsOf(await xls.write!(book(...parts)));
  expect(all.filter((type) => type === RECORD.CondFmt || type === RECORD.CF || type === RECORD.CondFmt12)).toEqual(
    [3, 2].flatMap((count) => [RECORD.CondFmt, ...Array.from({ length: count }, () => RECORD.CF)]),
  );
  expect((await sheetAgain(...parts)).conditions).toEqual(conditions);
});

test('a column format through IV differs from one that also sets the default for new columns', async () => {
  for (const end of [256, MAX_COLUMNS]) {
    const sheet = await sheetAgain((grid) => grid.columns(4, end - 4, { format: { font: { size: 20 } } }));
    expect(sheet.grid.column(255)?.format?.font?.size).toBe(20);
    expect(sheet.grid.column(MAX_COLUMNS - 1)?.format?.font?.size).toBe(end === MAX_COLUMNS ? 20 : undefined);
  }
});

test('only in xls does the font of a single column set the height even of rows not in the file', async () => {
  const workbook = book((grid) => {
    grid.columns(2, 1, { format: { font: { size: 20 } } });
    grid.rows(1, 1, {});
    grid.cell(2, 0, { value: 1 });
  });
  expect((await again(workbook)).sheets[0]!.defaults?.heightFromColumns).toBe(true);
  for (const format of [xlsx, xlsb]) {
    const sheet = (await format.read!(await format.write!(workbook))).sheets[0]!;
    expect(sheet.defaults?.heightFromColumns).toBeUndefined();
    expect(sheet.grid.row(0)).toBeUndefined();
    expect(sheet.grid.row(1)).toEqual({ hidden: false });
    expect(sheet.grid.row(2)).toBeUndefined(); // the cell already establishes its presence
  }
});

test('rows know of thick borders, which take room in Excel', async () => {
  const fill = (grid: GridBuilder): void => { grid.rows(1, 1, { thickTop: true }); grid.rows(2, 2, { thickBottom: true, height: 20 }); grid.rows(4, 1, { thickTop: true, thickBottom: true }); };
  expect([...(await again(book(fill))).sheets[0]!.grid.rows()]).toEqual([[1, 1, { thickTop: true }], [2, 2, { thickBottom: true, height: 20 }], [4, 1, { thickTop: true, thickBottom: true }]]);
});

test('in a sheet that hides its rows, those that the file has show', async () => {
  const { sheets: [sheet] } = await again(book((grid) => grid.rows(1, 2, {}), { defaults: { rowHeight: 15, zeroHeight: true } }));
  expect([...sheet!.grid.rows()]).toEqual([[1, 2, { hidden: false }]]);
});

test('what Excel demands and the model does not', async () => {
  const without = await again({ ...createWorkbook(), sheets: [], activeSheet: 3 });
  expect(without.sheets.map(({ name }) => name)).toEqual(['Sheet1']);
  const { view } = await sheetAgain(() => undefined, { view: { active: 'D22', selection: 'A1:B2' } });
  expect(view).toMatchObject({ active: 'D22', selection: 'A1:B2 D22' });
  const merges = Array.from({ length: 1100 }, (_, i) => `A${i + 1}:B${i + 1}`);
  expect((await sheetAgain(() => undefined, { merges: [...merges, 'IV2000:IX2000'] })).merges).toHaveLength(1100);
  const page = { headerFooter: { oddHeader: '&LAll', firstHeader: '&LFirst', differentFirst: true } };
  const [sheet, chart] = (await again(createWorkbook({
    sheets: [{ name: 'One', page, tabColor: { rgb: 'FF0000' } }, { name: 'Chart', type: 'chartsheet', page, tabColor: { rgb: 'FF0000' } }],
  }))).sheets;
  for (const one of [sheet, chart]) expect(one).toMatchObject({ page, tabColor: { rgb: 'FF0000' } });
});

test('headers align with the margins only if the file says so', async () => { // which files from before 2007 cannot; asked of Excel 2021
  const headers = [{ oddHeader: '&Lyes' }, { oddHeader: '&Lno', alignWithMargins: false }];
  const { sheets } = await again(createWorkbook({ sheets: headers.map((headerFooter, i) => ({ name: `S${i}`, page: { headerFooter } })) }));
  expect(sheets.map(({ page }) => page!.headerFooter)).toEqual(headers);
});

test('cells beyond what fits are left out', async () => {
  const {
    grid,
  } = await sheetAgain((grid) => {
    grid.cell(0, 0, { value: 1 });
    grid.cell(0, 256, { value: 2 });
    grid.cell(65_536, 0, { value: 3 });
  });
  expect([...grid.cells()]).toHaveLength(1);
});

const PIXEL = { type: 'image/png', data: encodePng({ width: 1, height: 1, data: new Uint8Array([10, 20, 30, 255]) }) };

test('the formula of a column of a table is that of its cells', async () => {
  const fill = (grid: GridBuilder): void => {
    ['Item', 'Price', 'Twice', 'Next'].forEach((value, column) => grid.cell(0, column, { value }));
    for (let row = 1; row < 5; row++) {
      grid.cell(row, 1, { value: row });
      grid.cell(row, 2, row === 1 ? { value: 7 } : { value: row * 2, formula: `B${row + 1}*2` });
    }
  };
  const table = { id: '1', name: 'Sales', range: 'A1:D5' }, warnings: string[] = [];
  const columns = [{ name: 'Item' }, { name: 'Price' }, { name: 'Twice', formula: 'B2*2' }, { name: 'Next' }];
  const workbook = book(fill, { tables: [{ ...table, columns }] });
  expect((await again(workbook)).sheets[0]!.tables![0]!.columns).toEqual(columns);
  const other = book(fill, { tables: [{ ...table, columns: columns.with(3, { name: 'Next', formula: 'C2+1' }) }] });
  await xls.write!(other, { onWarning: ({ message }) => warnings.push(message) });
  expect(warnings).toEqual(['Formulas of table columns whose cells have other ones or none, which this format goes by: 1']);
});

test('a sheet of macros and a dialog are written without what they cannot have', async () => {
  const warnings: string[] = [], defaults = { columnWidth: 1 }, more = { merges: ['A1:B2'], links: [{ range: 'A1', link: { url: 'https://example.com/' } }] };
  const { sheets: [first] } = book((grid) => grid.cell(0, 0, { value: 1 }), more);
  const sheets = (['macro', 'dialog'] as const).map((type) => ({ ...first!, id: type, name: type, type, defaults }));
  const file = await xls.write!(createWorkbook({ sheets: [first!, ...sheets] }), {
    onWarning: ({ message, where }) => warnings.push(`${where} ${message.slice(-3)}`),
  });
  expect(warnings).toEqual(['macro : 2', 'dialog : 3']);
  expect(strictXls(file)).toEqual([]);
  const [, macro, dialog] = (await xls.read!(file)).sheets;
  expect([macro!.type, macro!.grid.cell(0, 0)?.value, macro!.merges]).toEqual(['macro', 1, undefined]);
  expect([dialog!.type, dialog!.grid.used, dialog!.defaults?.columnWidth]).toEqual(['dialog', undefined, 1]); // its shapes go by the width
});

test('drawings, with a macro', async () => {
  const drawings: Sheet['drawings'] = [
    {
      anchor: { from: { cell: 'B2', dx: 0, dy: 0 }, to: { cell: 'D5', dx: 0, dy: 0 } }, macro: 'run',
      drawing: {
        type: 'shape', id: '1', geometry: { preset: 'ellipse' }, fill: { type: 'solid', color: { rgb: 'FF0000' } },
        text: richText('Go'),
      },
    },
    {
      anchor: { from: { cell: 'F2', dx: 0, dy: 0 }, to: { cell: 'G5', dx: 0, dy: 0 } },
      drawing: { type: 'picture', id: '2', image: { type: 'image', media: 'dot' } },
    },
  ];
  const { sheets: [sheet], media } = await again(book(() => {}, { drawings }, { media: { dot: PIXEL } }));
  const [shape, picture] = sheet!.drawings!;
  expect(shape).toMatchObject({
    anchor: drawings[0]!.anchor, macro: 'run',
    drawing: { geometry: { preset: 'ellipse' }, fill: { type: 'solid', color: { rgb: 'FF0000' } } },
  });
  expect(picture!.drawing.type === 'picture' && media[picture!.drawing.image.media!]).toEqual(PIXEL);
});

test('a drawing stays where it is in rows whose height nobody says', async () => {
  const anchor = { from: { cell: 'B2', dx: 6, dy: 8.75 }, to: { cell: 'D5', dx: 12, dy: 10.5 } };
  const drawing: Drawing = { type: 'shape', id: '1', geometry: { preset: 'rect' } };
  for (const size of [10, 11, 14]) {
    const { sheets: [sheet] } = await again(book(() => {}, { drawings: [{ anchor, drawing }] }, { styles: { Normal: { format: { font: { size } } } } }));
    const { from, to } = sheet!.drawings![0]!.anchor as typeof anchor;
    for (const [now, before] of [[from, anchor.from], [to, anchor.to]] as const) {
      expect(now.dx).toBeCloseTo(before.dx, 0);
      expect(now.dy).toBeCloseTo(before.dy, 0);
    }
  }
});

test('what is newer than the format in a drawing stands beside its shape, and SmartArt is shapes there', async () => {
  const anchor = { from: { cell: 'B2', dx: 0, dy: 0 }, to: { cell: 'D5', dx: 0, dy: 0 } };
  const accent = { theme: 'accent1' as const, changes: [['lumMod', 0.5]] as const };
  const shape: Drawing = {
    type: 'shape', id: '7', name: 'Box', geometry: { preset: 'rect' }, fill: { type: 'solid', color: accent },
    effects: { glow: { radius: 5, color: accent } }, text: richText([paragraph([run('Hi', { color: accent })])]),
  };
  const diagram: Drawing = {
    type: 'diagram', id: '8', parts: {},
    shapes: [{ type: 'shape', id: '9', geometry: { preset: 'ellipse' }, frame: { x: 0, y: 0, width: 20, height: 20 } }],
  };
  const file = await xls.write!(book(() => {}, { drawings: [{ anchor, drawing: shape }, { anchor, drawing: diagram }] }));
  const [found, smart] = (await xls.read!(file)).sheets[0]!.drawings!;
  expect(found!.drawing).toMatchObject({
    name: 'Box', fill: shape.fill, effects: shape.effects,
    text: { blocks: [{ content: [{ text: 'Hi', props: { color: accent } }] }] },
  });
  expect(smart!.drawing.type).toMatch(/diagram|group/);
  expect(recordsOf(file).filter((type) => type === RECORD.Obj)).toHaveLength(3);
});

test('pictures in the header and behind the sheet', async () => {
  const page = { headerFooter: { oddHeader: '&L&G', pictures: { LH: { media: 'dot', width: 30, height: 15 } } } };
  const { sheets: [sheet, chart], media } = await again(createWorkbook({
    sheets: [{ name: 'One', page, background: 'dot' }, { name: 'Chart', type: 'chartsheet', page }], media: { dot: PIXEL },
  }));
  for (const one of [sheet, chart]) {
    const { LH } = one!.page!.headerFooter!.pictures!;
    expect(LH).toMatchObject({ width: 30, height: 15 });
    expect(media[LH!.media]).toEqual(PIXEL);
  }
  expect(media[sheet!.background!]!.type).toBe('image/bmp');
});

const CHART: Chart = {
  plots: [{ id: 'a', type: 'bar', grouping: 'stacked', overlap: 100, gapWidth: 80, axes: ['1', '2'] }],
  series: [
    {
      plot: 'a', index: 1, name: { formula: 'One!$B$1', values: ['First'] },
      categories: { formula: 'One!$A$2:$A$4', values: ['x', 'y', 'z'] }, values: { formula: 'One!$B$2:$B$4', values: [1, 2, 3] },
      fill: { type: 'solid', color: { rgb: 'FF8800' } },
    },
    {
      plot: 'a', index: 0, name: { values: ['Second'] }, values: { formula: 'One!$C$2:$C$4', values: [4, 5, 6] },
      trendlines: [{ type: 'linear' }],
      errorBars: [{ direction: 'y', type: 'both', amount: 'custom', plus: { values: [1, 2] }, minus: { values: [3] } }],
    },
  ],
  axes: [
    { id: '1', type: 'category', crosses: '2', position: 'bottom' },
    { id: '2', type: 'value', crosses: '1', position: 'left', min: 0, max: 20, majorGridlines: {} },
  ],
  title: { text: richText('Both') }, legend: { position: 'right' },
};

test('a Pareto chart comes as its columns alone', async () => {
  const drawing = { type: 'chart', id: '1', chart: createChart('pareto', { series: [{ values: { values: [3, 5, 2] } }] }) } as const;
  const { sheets: [sheet] } = await again(createWorkbook({ sheets: [{ name: 'One', drawings: [{ anchor: { x: 0, y: 0, width: 200, height: 100 }, drawing }] }] })), chart = (sheet!.drawings![0]!.drawing as { chart: Chart }).chart;
  expect([chart.plots.map(({ type }) => type), chart.series.map(({ values }) => values?.values)]).toEqual([['bar'], [[3, 5, 2]]]);
});

test('a chart, on a sheet and as one', async () => {
  const drawing = { type: 'chart' as const, id: '1', chart: CHART };
  const anchor = { from: { cell: 'B2', dx: 0, dy: 0 }, to: { cell: 'H20', dx: 0, dy: 0 } };
  const workbook = book(() => {}, { drawings: [{ anchor, drawing }] });
  const {
    sheets,
  } = await again({
    ...workbook,
    sheets: [
      workbook.sheets[0]!,
      { ...workbook.sheets[1]!, type: 'chartsheet', drawings: [{ anchor: { x: 0, y: 0, width: 600, height: 400 }, drawing }] },
    ],
  });
  for (const sheet of sheets) {
    const [found] = sheet.drawings!, { chart } = found!.drawing as typeof drawing;
    expect(chart.plots).toMatchObject([{ type: 'bar', grouping: 'stacked', overlap: 100, gapWidth: 80 }]);
    expect(chart.series).toMatchObject([
      {
        index: 1, name: { formula: 'One!$B$1', values: ['First'] }, categories: { values: ['x', 'y', 'z'] },
        values: { formula: 'One!$B$2:$B$4', values: [1, 2, 3] }, fill: { type: 'solid', color: { rgb: 'FF8800' } },
      },
      {
        index: 0, name: { values: ['Second'] }, values: { values: [4, 5, 6] }, trendlines: [{ type: 'linear' }],
        errorBars: [{ type: 'both', plus: { values: [1, 2] }, minus: { values: [3] } }],
      },
    ]);
    expect(chart.axes).toMatchObject([{ type: 'category' }, { type: 'value', min: 0, max: 20 }]);
    expect(chart.legend).toEqual({ position: 'right' }); // nothing of its own
  }
  expect(sheets[1]!.type).toBe('chartsheet');
});

test('the three chart sheet PrintSize modes as Excel 2021 printed the same Chart record', async () => {
  const drawing = { type: 'chart' as const, id: '1', chart: CHART };
  const anchor = { x: 30, y: 19.5, width: 399.75, height: 300 };
  const margins = { left: 54, right: 54, top: 72, bottom: 72, header: 36, footer: 36 };
  for (const [record, chartSize, printed] of [
    [1, 'actual', anchor],
    [2, 'proportional', { x: 33, y: 0, width: 608.25, height: 457.5 }],
    [3, 'full', { x: 0, y: 0, width: 674.25, height: 457.5 }],
  ] as const) {
    const base = book(() => {}), page = { paper: 1, landscape: true, margins, chartSize };
    const workbook: Workbook = {
      ...base, sheets: [base.sheets[0]!, { ...base.sheets[1]!, type: 'chartsheet', page, drawings: [{ drawing, anchor }] }],
    };
    const file = await xls.write!(workbook), records = new Records(readStream(readCfb(file), 'Workbook')!);
    const found: number[] = [];
    while (records.move()) {
      if (records.type === RECORD.PrintSize) found.push(records.reader().u16());
      if (records.type === C.Chart) {
        const data = records.reader();
        for (let i = 0; i < 4; i++) found.push(data.i32() / 65536);
      }
    }
    expect(found).toEqual([record, 30, 19.5, 407.25, 307.5]);
    const saved = await again(workbook);
    expect(saved.sheets[1]!.page?.chartSize).toBe(chartSize);
    expect(saved.sheets[1]!.drawings![0]!.anchor).toEqual(anchor);
    for (const format of [xlsx, xlsb]) {
      const imported = await format.read!(await format.write!(saved));
      expect(imported.sheets[1]!.drawings![0]!.anchor).toEqual(printed);
    }
  }
});

test('a legend that is put somewhere is still of its side, and the data under a chart has its own font and lines', async () => {
  const layout = { x: 0.4, y: 0.1, width: 0.2, height: 0.05, xEdge: true, yEdge: true };
  const line = { fill: { type: 'solid', color: { rgb: 'FF0000' } }, width: 1.5 } as const, font = { size: 7 };
  const chart: Chart = { ...CHART, legend: { position: 'top', layout, font: { size: 12 } }, dataTable: { outline: true, font, line } };
  const { drawings } = await sheetAgain(() => {}, {
    drawings: [{ anchor: { x: 0, y: 0, width: 600, height: 400 }, drawing: { type: 'chart', id: '1', chart } }],
  });
  const found = drawings![0]!.drawing as Extract<Drawing, { type: 'chart' }>;
  expect(found.chart.legend).toMatchObject({ position: 'top', font: { size: 12 } });
  expect(found.chart.legend!.layout!.x).toBeCloseTo(0.4, 3);
  expect(found.chart.dataTable).toMatchObject({ outline: true, font, line: { fill: line.fill } });
});

const chartAgain = async (chart: Chart): Promise<Chart> => {
  const { drawings } = await sheetAgain(() => {}, { drawings: [{ anchor: { x: 0, y: 0, width: 600, height: 400 }, drawing: { type: 'chart', id: '1', chart } }] });
  return (drawings![0]!.drawing as Extract<Drawing, { type: 'chart' }>).chart;
};

test('what the records of a chart have no place for is said behind them', async () => {
  const [plot] = CHART.plots, [across, up] = CHART.axes;
  const { axes, title, legend, view } = await chartAgain({
    ...CHART, plots: [{ ...plot!, threeD: true }], view: { rotationX: 10, rotationY: 30, rightAngles: true }, title: { ...CHART.title, overlay: true },
    legend: { position: 'right', overlay: true }, axes: [{ ...across!, singleLevel: true }, { ...up!, min: 1, max: 64, logBase: 2 }],
  });
  expect(axes).toMatchObject([{ singleLevel: true }, { logBase: 2 }]);
  expect(axes[1]!.max).toBeCloseTo(64);
  expect([title!.overlay, legend!.overlay]).toEqual([true, true]);
  expect(view).toEqual({ rotationX: 10, rotationY: 30, rightAngles: true });
  expect((await chartAgain({ ...CHART, plots: [{ ...plot!, threeD: true }], view: { height: 70 } })).view!.height).toBe(70);
});

test('looks of a chart are as exact as in newer files: colors of the theme, widths, effects, fonts, and what is automatic', async () => {
  const accent = { type: 'solid', color: { theme: 'accent2', changes: [['lumMod', 0.6]] } } as const, line = { fill: accent, width: 2.25, cap: 'round' } as const;
  const gradient = { type: 'gradient', stops: [{ at: 0, color: { theme: 'accent1' } }, { at: 1, color: { theme: 'accent3' } }], angle: 90 } as const;
  const font = { size: 9, color: { theme: 'dk1', changes: [['lumMod', 0.65], ['lumOff', 0.35]] }, font: { latin: '+mn-lt' } } as const;
  const [first, second] = CHART.series, [across, up] = CHART.axes, [plot] = CHART.plots;
  const chart: Chart = {
    ...CHART, style: 10, font, area: { fill: gradient, line }, plotArea: { fill: { type: 'none' } }, legend: { position: 'right', font, line },
    series: [{ ...first!, fill: accent, line, points: { 1: { fill: gradient } } }, { ...second!, trendlines: [{ type: 'linear', line }] }],
    axes: [{ ...across!, font, line }, { ...up!, majorGridlines: { line }, minorGridlines: {} }],
  };
  const found = await chartAgain(chart), [one, two] = found.series;
  expect(found).toMatchObject({ style: 10, font, area: chart.area, plotArea: chart.plotArea, legend: chart.legend });
  expect(found.area).toEqual(chart.area);
  expect(one).toMatchObject({ fill: accent, line, points: { 1: { fill: gradient } } });
  expect([two!.fill, two!.line]).toEqual([undefined, undefined]);
  expect(two!.trendlines).toMatchObject([{ line }]);
  expect(found.axes).toMatchObject([{ font, line }, { majorGridlines: { line }, minorGridlines: {} }]);
  expect([found.axes[1]!.line, found.axes[1]!.font]).toEqual([undefined, undefined]);
  const lines: Chart = {
    ...CHART, plots: [{ ...plot!, type: 'line', grouping: 'standard', dropLines: { line }, upDownBars: { up: { fill: accent }, down: {} } }],
    series: [{ ...first!, marker: { symbol: 'diamond', size: 7, fill: accent, line } }],
  };
  const drawn = await chartAgain(lines);
  expect(drawn.plots[0]).toMatchObject({ dropLines: { line }, upDownBars: { up: { fill: accent }, down: {} } });
  expect(drawn.series[0]!.marker).toEqual({ symbol: 'diamond', size: 7, fill: accent, line });
});

test('a chart that is not to be titled with the name of its series says so, as Excel does', async () => {
  const { title: _, ...untitled } = CHART, one = { ...untitled, series: CHART.series.slice(0, 1), noAutoTitle: true };
  const titles: number[] = [];
  const file = await xls.write!(book(() => {}, { drawings: [{ anchor: { x: 0, y: 0, width: 300, height: 200 }, drawing: { type: 'chart', id: '1', chart: one } }] }));
  for (const all = new Records(readStream(readCfb(file), 'Workbook')!); all.move();) {
    if (all.number === C.Text) titles.push(all.reader().skip(24).u16());
    else if (all.number === C.ObjectLink && all.reader().u16() !== TITLE) titles.pop();
  }
  expect(titles.at(-1)! & DELETED).toBe(DELETED);
  expect(await chartAgain(one)).toMatchObject({ noAutoTitle: true });
});

test.each([['an embedded object', undefined], ['an ActiveX control', '<ax:ocx ax:classid="{D7053240-CE69-11CD-A777-00DD01143C57}"/>']])('%s of newer files is the picture of how it looked last', async (_, control) => {
  const drawing = { type: 'shape', id: '7', name: 'Object 1', hidden: true, geometry: { preset: 'rect' } } as const;
  const { sheets: [sheet], media } = await again(book(() => {}, {
    drawings: [{ anchor: { x: 0, y: 0, width: 60, height: 40 }, drawing, image: { type: 'image', media: 'dot' }, ...(control && { control }) }],
  }, { media: { dot: PIXEL } }));
  const [found] = sheet!.drawings!;
  expect(found!.drawing).toMatchObject({ type: 'picture', name: 'Object 1' });
  expect(found!.drawing.hidden).toBeUndefined();
  expect(found!.drawing.type === 'picture' && media[found!.drawing.image.media!]).toEqual(PIXEL);
});

test('a typed title keeps the looks of its parts, and one of several paragraphs its text', async () => {
  const text = richText([paragraph([run('Sales of '), run('žluť', { italic: true, color: { theme: 'accent2' }, font: { latin: '+mn-lt' } })])]);
  const { title } = await chartAgain({ ...CHART, title: { text } });
  expect(title!.text).toEqual(text);
  const two = await chartAgain({ ...CHART, title: { text: richText([paragraph([run('One')]), paragraph([run('Two', { bold: true })])]) } });
  expect(plainText(two.title!.text!)).toBe('One\nTwo');
});

test('lines from the labels of a pie to its slices are there or not, with a look of their own', async () => {
  const line = { fill: { type: 'solid', color: { theme: 'accent2' } }, width: 1.5 } as const, [first] = CHART.series;
  const pieWith = async (leaderLines: NonNullable<Chart['series'][number]['labels']>['leaderLines']) => (await chartAgain({
    plots: [{ id: 'a', type: 'pie' }], axes: [], series: [{ ...first!, plot: 'a', labels: { showValue: true, leaderLines } }],
  })).series[0]!.labels!.leaderLines;
  expect(await pieWith({ line })).toEqual({ line });
  expect(await pieWith({})).toEqual({});
  expect(await pieWith(false)).toBeUndefined();
});

test('labels of trend lines, fonts in the legend, pictures on walls and wide views', async () => {
  const [first, second] = CHART.series, [plot] = CHART.plots, line = { fill: { type: 'solid', color: { rgb: 'FF0000' } }, width: 2 } as const;
  const label = { font: { size: 14, color: { rgb: '0000FF' } }, line, format: '0.000' } as const;
  const { series, legend } = await chartAgain({
    ...CHART, legend: { position: 'right', entries: { 0: { font: { bold: true } }, 1: { hidden: true }, 2: { hidden: true }, 3: { font: { size: 6 } } } },
    series: [{ ...first!, trendlines: [{ type: 'linear', showEquation: true, label }] }, { ...second!, trendlines: [{ type: 'linear' }] }],
  });
  expect(series[0]!.trendlines![0]).toMatchObject({ showEquation: true, label });
  expect(series[1]!.trendlines![0]!.label).toBeUndefined();
  expect(legend!.entries).toEqual({ 0: { font: { bold: true } }, 1: { hidden: true }, 2: { hidden: true }, 3: { font: { size: 6 } } });
  const wall = { fill: { type: 'image', media: 'dot.png' }, picture: { format: 'stack' } } as const;
  const { drawings } = (await again({
    ...book(() => {}, {
      drawings: [{ anchor: { x: 0, y: 0, width: 600, height: 400 }, drawing: { type: 'chart', id: '1', chart: { ...CHART, plots: [{ ...plot!, threeD: true }], view: { perspective: 120 }, backWall: wall } } }],
    }), media: { 'dot.png': PIXEL },
  })).sheets[0]!, { chart } = drawings![0]!.drawing as Extract<Drawing, { type: 'chart' }>;
  expect(chart.backWall).toMatchObject({ fill: { type: 'image' }, picture: { format: 'stack' } });
  expect(chart.view!.perspective).toBe(120);
  const flat = await chartAgain({ ...CHART, plots: [{ id: 'a', type: 'surface', axes: ['1', '2'] }], view: { rotationX: 90, rotationY: 0, perspective: 0 }, floor: { line } });
  expect(flat.floor!.line).toEqual(line);
  expect(flat.plots[0]!.grouping).toBeUndefined();
});

test('an axis that is not shown is there all the same, and the units of one have a label', async () => {
  const [across, up] = CHART.axes;
  const { axes } = await chartAgain({ ...CHART, axes: [{ ...across!, hidden: true, labels: 'low', title: { text: richText('Left') } }, { ...up!, displayUnits: { unit: 'thousands', label: { text: richText('In thousands') } } }] });
  expect(axes).toMatchObject([{ hidden: true, labels: 'low' }, { displayUnits: { unit: 'thousands' } }]);
  expect(plainText(axes[0]!.title!.text!)).toBe('Left');
  expect(axes[1]!.hidden).toBeUndefined();
  const line = { fill: { type: 'none' } } as const, bare = (await chartAgain({ ...CHART, axes: [{ ...across!, line }, up!] })).axes[0]!;
  expect([bare.line, bare.hidden]).toEqual([line, undefined]);
  expect(plainText(axes[1]!.displayUnits!.label!.text!)).toBe('In thousands');
  expect((await chartAgain({ ...CHART, axes: [] })).axes).toMatchObject([{ type: 'category', hidden: true }, { type: 'value', hidden: true }]);
});

test('charts of every kind', async () => {
  for (const type of ['bar', 'line', 'area', 'pie', 'doughnut', 'scatter', 'bubble', 'radar', 'surface'] as const) {
    const plot = { id: 'a', type, axes: ['1', '2'] } as Chart['plots'][number], axes = type === 'pie' || type === 'doughnut' ? [] : CHART.axes;
    expect((await chartAgain({ ...CHART, plots: [plot], axes, series: CHART.series.slice(0, 1) })).plots[0]!.type).toBe(type);
  }
});

test('axes of months cross at a day', async () => {
  const [across, up] = CHART.axes, first = 40_269; // the first of April 2010
  const { axes } = await chartAgain({ ...CHART, axes: [{ ...across!, type: 'date', baseTimeUnit: 'months', min: first }, { ...up!, crossesAt: first + 30 }] });
  expect(axes).toMatchObject([{ type: 'date', baseTimeUnit: 'months', min: first }, { crossesAt: first + 30 }]);
});

test('slices that were moved to the second pie, and names around a radar', async () => {
  const ofPie = { id: 'a', type: 'ofPie', second: 'bar', splitBy: 'custom', splitPoints: [0, 2] } as const, [series] = CHART.series;
  expect((await chartAgain({ ...CHART, plots: [ofPie], series: [series!], axes: [] })).plots[0]).toMatchObject({ splitBy: 'custom', splitPoints: [0, 2] });
  const radar = async (labels: 'none' | 'nextTo') =>
    (await chartAgain({ ...CHART, plots: [{ id: 'a', type: 'radar', axes: ['1', '2'] }], axes: [{ ...CHART.axes[0]!, labels }, CHART.axes[1]!] })).axes[0]!.labels;
  expect([await radar('none'), await radar('nextTo')]).toEqual(['none', 'nextTo']);
});

test('a chart in the file of an embedded object has what is drawn on it', async () => {
  const note: Drawing = { type: 'shape', id: '5', geometry: { preset: 'rect' }, text: richText('Here') };
  const chart = { ...CHART, shapes: [{ from: [0.25, 0.5], to: [0.5, 0.75], drawing: note }] } as const;
  const file = await xls.write!(book(() => {}, { drawings: [{ anchor: { x: 0, y: 0, width: 600, height: 400 }, drawing: { type: 'chart', id: '1', chart } }] }));
  const [shape, ...others] = readChartObject(file)!.chart.shapes!;
  expect(others).toEqual([]);
  expect(shape).toMatchObject({ from: [0.25, 0.5], to: [0.5, 0.75], drawing: { type: 'shape', geometry: { preset: 'rect' } } });
  expect(plainText((shape!.drawing as Extract<Drawing, { type: 'shape' }>).text!)).toBe('Here');
});

test('a chart in the file of an embedded object has the number format of its cells', async () => {
  const file = await xls.write!(book((grid) => {
    for (const row of [1, 2, 3]) grid.cell(row, 1, { value: row, format: { number: '#,##0.000' } });
  }, { drawings: [{ anchor: { x: 0, y: 0, width: 600, height: 400 }, drawing: { type: 'chart', id: '1', chart: CHART } }] }));
  expect(readChartObject(file)!.chart.series.map(({ values }) => values?.format)).toEqual(['#,##0.000', undefined]);
});

test('the data of a chart keeps the number format that it says its cells have', async () => {
  const chart = { ...CHART, series: CHART.series.map((one) => ({ ...one, values: { ...one.values!, format: '0.00%' } })) };
  const { sheets: [sheet] } = await again(book(() => {}, {
    drawings: [{ anchor: { x: 0, y: 0, width: 600, height: 400 }, drawing: { type: 'chart', id: '1', chart } }],
  }));
  const { drawing } = sheet!.drawings![0]!;
  expect(drawing.type === 'chart' && drawing.chart.series.map(({ values }) => values?.format)).toEqual(['0.00%', '0.00%']);
});

test('an embedded object whose chart was edited is a chart', async () => {
  const object = { type: 'object', id: '1', program: 'Excel.Chart.8', ...shownBy(CHART) } as const, anchor = { x: 0, y: 0, width: 600, height: 400 };
  const typeOf = async (chart: Chart): Promise<string> =>
    (await sheetAgain(() => {}, { drawings: [{ anchor, drawing: { ...object, chart } }] })).drawings![0]!.drawing.type;
  expect(await typeOf({ ...CHART, title: { text: richText('Other') } })).toBe('chart');
  expect(await typeOf(CHART)).not.toBe('chart');
});

test('categories that a filter hides are there again, and that is told', async () => {
  const anchor = { x: 0, y: 0, width: 600, height: 400 }, chart: Chart = { ...CHART, hiddenCategories: [1] }, warnings: string[] = [];
  const file = await xls.write!(book(() => {}, { drawings: [{ anchor, drawing: { type: 'chart', id: '1', chart } }] }), {
    onWarning: ({ message }) => warnings.push(message),
  });
  expect(warnings).toEqual(['Charts with a filter, which show all their categories in this format: 1']);
  const found = (await xls.read!(file)).sheets[0]!.drawings![0]!.drawing as Extract<Drawing, { type: 'chart' }>;
  expect(found.chart.series[0]!.categories!.values).toEqual(['x', 'y', 'z']);
});

test('how a sheet sums up others is kept, also without a pivot table', async () => {
  const out = new RecordWriter();
  out.record(RECORD.DCon, (to) => to.u16(8).u16(1).u16(0).u16(0));
  const workbook = book(() => {}), part = `sheet ${workbook.sheets[0]!.id}/consolidation`;
  const { kept } = await again({ ...workbook, kept: { format: 'xls', parts: { [part]: keptRecords(out.out.copy()) } } });
  expect(Object.entries(kept!.parts).find(([name]) => name.endsWith('/consolidation'))?.[1].data).toEqual(out.out.copy());
});

test('a late QsiSXTag belongs to its query or pivot even after other sheet records', () => {
  const input = new RecordWriter(), query = new RecordWriter(), pivot = new RecordWriter();
  for (const writer of [input, pivot]) writer.value(RECORD.SxView, 7);
  input.value(RECORD.Window2, 0);
  for (const writer of [input, pivot]) {
    writer.record(RECORD.QsiSXTag, (out) => out.u16(RECORD.QsiSXTag).u16(0).u16(1));
    writer.value(RECORD.SXViewEx9, 1);
  }
  for (const writer of [input, query]) writer.value(RECORD.Qsi, 1);
  input.value(RECORD.CodeName, 0);
  for (const writer of [input, query]) {
    writer.record(RECORD.QsiSXTag, (out) => out.u16(RECORD.QsiSXTag).zeros(4));
    writer.value(RECORD.DBQueryExt, 2);
  }
  const rows = (writer: RecordWriter) => { writer.value(Qsir, 1); writer.value(Qsif, 2); };
  rows(input);
  input.value(RECORD.PhoneticInfo, 0);
  for (const writer of [input, query]) {
    for (const kind of [5, 6, 6, 5]) writer.record(RECORD.SXAddl, (out) => out.u16(RECORD.SXAddl).u16(0).u8(kind).u8(0));
  }
  rows(query);
  for (const writer of [input, query]) writer.value(RECORD.Qsi, 3);
  const records = new Records(input.out.copy()), keeper = new RecordKeeper('sheet');
  while (records.move()) keeper.take(records);
  expect(keeper.get('pivots')).toEqual(pivot.out.copy());
  expect(keeper.get('queries')).toEqual(query.out.copy());
  expect(keeper.get('phonetics')).toHaveLength(6);
});

test('sheets of another workbook that were not found the last time', async () => {
  const sheets = [{ name: 'Gone', cells: { A1: 5, C1: { error: '#REF!' } }, lost: true }, { name: 'There', cells: { B2: 'x' } }] as const;
  const { externals } = await again(book((grid) => grid.cell(0, 0, { value: 5, formula: '[1]Gone!A1' }), {}, {
    externals: [{ target: 'other.xls', sheets }],
  }));
  expect(externals![0]!.sheets).toEqual(sheets);
});

test('macros stay as they go from one of the formats to another', async () => {
  const data = new Uint8Array([1, 2, 3]), project = writeCfb({ entries: [['VBA', { entries: [['dir', data]] }], ['PROJECT', data]] });
  const kept = {
    format: 'xlsx', parts: { '/xl/macros.bin': { type: MACROS, data: project, from: { source: '/xl/workbook.xml', id: 'rId9', type: 'vbaProject' } } },
  };
  let workbook = book(() => {}, { code: 'First' }, { kept, extra: codeNameXml('Whole & all') });
  for (const { write, read } of [xls, xls, xlsm, xls, xlsb, xls, xlsm]) {
    const file = await write!(workbook);
    if (isCfb(file)) expect(strictXls(file)).toEqual([]);
    workbook = await read!(file);
    expect(readStream(readCfb(macrosOf(workbook.kept)!), 'VBA/dir')).toEqual(data);
    expect([codeNameOf(workbook.extra), workbook.sheets[0]!.code]).toEqual(['Whole & all', 'First']);
  }
  expect(macrosOf((await xlsx.read!(await xlsx.write!(await xls.read!(await xls.write!(workbook))))).kept)).toBeUndefined();
  expect(codeNameOf((await again(book(() => {}, {}, { extra: codeNameXml('NoMacros') }))).extra)).toBe('NoMacros');
});

test('what signs macros goes along with them, but for the kinds that are newer than the format', async () => {
  const project = writeCfb({ entries: [['PROJECT', new Uint8Array([1])]] }), signature = new Uint8Array([9, 8, 7, 6, 5]);
  const signed = (id: string, kind = ''): KeptPart => ({
    type: `application/vnd.ms-office.vbaProjectSignature${kind}`, data: signature,
    from: { source: '/xl/vbaProject.bin', id, type: `vbaProjectSignature${kind}` },
  });
  const parts = {
    '/xl/vbaProject.bin': { type: MACROS, data: project, from: { source: '/xl/workbook.xml', id: 'rId9', type: 'vbaProject' } },
    '/xl/vbaProjectSignature.bin': signed('rId1'), '/xl/vbaProjectSignatureAgile.bin': signed('rId2', 'Agile'),
  };
  let workbook = book(() => {}, {}, { kept: { format: 'xlsx', parts } });
  const warnings: string[] = [];
  for (const { write, read } of [xlsm, xls, xls, xlsb, xls, xlsm]) {
    workbook = await read!(await write!(workbook, { onWarning: ({ message }) => { warnings.push(message); } }));
    expect(macroSignatureOf(workbook.kept)).toEqual(signature);
  }
  expect(warnings).toEqual(['Signatures of macros by later versions of Office, which this format does not have: 1']);
  const hidden = await xls.read!(await xls.write!(workbook, { password: 'x' }), { password: 'x' });
  expect(macroSignatureOf(hidden.kept)).toEqual(signature);
});

test('the font of what is above the characters of a sheet has another number in the next file, and is the same', async () => {
  const kana = { font: { latin: 'MS PGothic' }, size: 6 }, out = new RecordWriter();
  out.record(RECORD.PhoneticInfo, (to) => to.u16(40).u16(0x37).u16(1).u16(2).u16(3).u16(0).u16(0));
  const workbook = book((grid) => grid.cell(0, 0, { value: 1 })), { id } = workbook.sheets[0]!, name = `sheet ${id}/phonetics`;
  const data = withFont(out.out.copy(), (number) => (number === 40 ? kana : undefined));
  const found = await again({ ...workbook, kept: { format: 'xls', parts: { [name]: keptRecords(data) } } });
  const part = Object.entries(found.kept!.parts).find(([key]) => key.endsWith('/phonetics'))![1].data;
  let font: CellFont | undefined;
  const rest = renumberFont(part, (one) => { font = one; return 40; });
  expect(font).toMatchObject(kana);
  expect(rest).toEqual(out.out.copy());
  const records = new Records(part);
  while (records.type !== RECORD.PhoneticInfo) records.move();
  expect(records.reader().u16()).toBeLessThan(10);
});

test('a file that is cut off gives what is there', async () => {
  const file = await xls.write!(book((grid) => { for (let row = 0; row < 2000; row++) grid.cell(row, 0, { value: row }); }));
  const stream = readStream(readCfb(file), 'Workbook')!;
  const warnings: string[] = [];
  const {
    sheets,
  } = await xls.read!(writeCfb({ entries: [['Workbook', stream.slice(0, stream.length * 0.6)]] }), {
    onWarning: ({ message }) => warnings.push(message),
  });
  expect([...sheets[0]!.grid.cells()].length).toBeGreaterThan(500);
  expect(warnings).toContain('The sheet is missing');
});

test('any damage is a refusal or a warning', async () => {
  const file = await xls.write!(book((grid) => {
    for (let i = 0; i < 60; i++) grid.cell(i, 0, { value: `text ${i}`, formula: `SUM(A${i + 2}:B9)` });
  }, { merges: ['A1:B2'] })), stream = readStream(readCfb(file), 'Workbook')!;
  let seed = 7;
  const random = (most: number): number => (seed = (seed * 48_271) % 2_147_483_647) % most;
  for (let round = 0; round < 200; round++) {
    const damaged = stream.slice();
    for (let i = 0; i < 5; i++) damaged[random(damaged.length)] = random(256);
    try {
      await xls.read!(damaged);
    } catch (error) {
      expect(error).toBeInstanceOf(DocumentError);
    }
  }
});

test('a password, which hides the properties too', async () => {
  const workbook = {
    ...book((grid) => { for (let i = 0; i < 3000; i++) grid.cell(i, 0, { value: `text ${i}` }); }),
    properties: { title: 'Secret plans' },
  };
  const file = await xls.write!(workbook, { password: 'pâss' }), storage = readCfb(file);
  await expect(xls.read!(file)).rejects.toThrow(DocumentError);
  await expect(xls.read!(file, { password: 'other' })).rejects.toThrow(DocumentError);
  expect([...storage.entries.values()].some((entry) =>
    'read' in entry && new TextDecoder('latin1').decode(entry.read()).includes('Secret'))).toBe(false);
  const { sheets, properties } = await xls.read!(file, { password: 'pâss' });
  expect([sheets[0]!.grid.cell(2999, 0)?.value, sheets[1]!.name, properties.title]).toEqual(['text 2999', 'Two', 'Secret plans']);
});

test('what does not fit is told', async () => {
  const warnings: string[] = [], workbook = book((grid) => {
    grid.cell(0, 0, { value: 3, formula: `LEN("${'x'.repeat(300)}")` });
    grid.cell(1, 0, { value: 4, formula: 'A70001+3' });
    grid.cell(0, 300, { value: 1 });
    grid.cell(70_000, 0, { value: 1 });
    grid.cell(70_001, 0, { value: 1 });
  }, {
    merges: ['A1:B1', 'A70000:B70000'],
    drawings: [{
      anchor: { x: 0, y: 0, width: 9, height: 9 },
      drawing: { type: 'picture', id: '1', image: { type: 'image', media: 'logo' }, frame: { x: 0, y: 0, width: 9, height: 9 } },
    }],
  });
  const media = { logo: { type: 'image/svg+xml', data: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>') } };
  await xls.write!({ ...workbook, media }, { onWarning: ({ message, where }) => warnings.push(`${where}: ${message}`) });
  expect(warnings).toEqual([
    'One: Cells beyond row 65,536 or column IV, where this format ends: 3',
    'One: Merges, links, notes, rules, tables and drawings beyond row 65,536 or column IV, where this format ends: 1',
    'One: Formulas that cannot be written in this format, only their results: 2',
    'One: Pictures of a kind that this format does not have: 1',
  ]);
});
