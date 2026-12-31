// Whole files, read and written: one test for each thing that was once wrong or is easily so.
import { expect, test } from 'vitest';
import { Package } from '../../core/package/opc.ts';
import { decodeXml } from '../../core/package/xml.ts';
import { readZip, writeZip } from '../../core/package/zip.ts';
import { isRichText, paragraph, plainText, richText, run } from '../../core/text/text.ts';
import type { Chart } from '../../core/chart/model.ts';
import { createSheet, createWorkbook } from '../create.ts';
import { phoneticsOf } from '../biff/phonetics.ts';
import { Calculation } from '../formula/calculation.ts';
import { GridBuilder } from '../grid.ts';
import type { Cell, RowInfo, Sheet, SheetDrawing, Workbook } from '../model.ts';
import { xls } from '../xls/index.ts';
import { xlsb } from '../xlsb/index.ts';
import { xlsm, xlsx } from './index.ts';
import { writePackage } from './write.ts';

const MAIN =
  'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

interface Parts {
  readonly sheet?: string;                 // the content of x:worksheet
  readonly styles?: string;
  readonly strings?: string;
  readonly workbook?: string;              // after x:sheets
  readonly more?: (file: Package) => void;
}

function pack({ sheet = '<sheetData/>', styles, strings, workbook = '', more }: Parts): Uint8Array {
  const file = new Package();
  file.set(
    '/xl/workbook.xml',
    `${TYPE}.sheet.main+xml`,
    `<workbook ${MAIN}><sheets><sheet name="One" sheetId="1" r:id="rId1"/></sheets>${workbook}</workbook>`,
  );
  file.set('/xl/worksheets/sheet1.xml', `${TYPE}.worksheet+xml`, `<worksheet ${MAIN}>${sheet}</worksheet>`);
  file.relate('', 'officeDocument', '/xl/workbook.xml');
  file.relate('/xl/workbook.xml', 'worksheet', '/xl/worksheets/sheet1.xml');
  for (const [name, type, text] of [['styles', 'styles', styles], ['sharedStrings', 'sharedStrings', strings]] as const) {
    if (text === undefined) continue;
    file.set(`/xl/${name}.xml`, `${TYPE}.${type}+xml`, text);
    file.relate('/xl/workbook.xml', type, `/xl/${name}.xml`);
  }
  more?.(file);
  return file.write();
}

const read = async (parts: Parts): Promise<Workbook> => xlsx.read!(pack(parts));
const again = async (workbook: Workbook): Promise<Workbook> => xlsx.read!(await xlsx.write!(workbook));
const partOf = async (workbook: Workbook, part: string, format = xlsx): Promise<string> =>
  decodeXml(Package.read(await format.write!(workbook)).data(part) ?? new Uint8Array());
const withGrid = (fill: (grid: GridBuilder) => void, rest: Partial<Sheet> = {}): Workbook => {
  const grid = new GridBuilder();
  fill(grid);
  return createWorkbook({ sheets: [{ ...rest, name: 'One', grid: grid.build() }] });
};
const cells = (sheet: Sheet): (readonly [number, number, Cell])[] =>
  [...sheet.grid.cells()].map(([row, column, cell]) => [row, column, cell]);
const rows = (sheet: Sheet): (readonly [number, number, RowInfo])[] =>
  [...sheet.grid.rows()].map(([at, count, info]) => [at, count, info]);

test.each([1, 2])('Excel Compatibility Version %i and its warning threshold survive XML and binary workbooks', async (version) => {
  const sheet = '<sheetData><row r="1"><c r="A1" t="str"><v>A😂B</v></c><c r="B1"><f>LEN(A1)</f></c></row></sheetData>';
  const workbook = '<extLst><ext xmlns:new="http://schemas.microsoft.com/office/spreadsheetml/2024/workbookCompatibilityVersion" '
    + `uri="{D14903EA-33C4-47F7-8F05-3474C54BE107}"><new:version warnBelowVersion="1" setVersion="${version}"/></ext></extLst>`;
  const book = await read({ sheet, workbook });
  for (const codec of [xlsx, xlsb]) {
    const copy = await codec.read!(await codec.write!(book));
    expect(copy.calculation).toMatchObject({ compatibilityVersion: version, warnBelowVersion: 1 });
    const calc = new Calculation(copy, { all: true });
    await calc.finish();
    expect(calc.value(0, 0, 1)).toBe(version === 1 ? 4 : 3);
  }
});

test('an older Excel add-in called Concat stays distinct from the built-in, even after recalculation', async () => {
  const sheet = '<sheetData><row r="1"><c r="A1"><v>3</v></c>'
    + '<c r="B1" t="e"><f>Concat("C",A1,"QueryPage")</f><v>#VALUE!</v></c>'
    + '<c r="C1"><f>_xlfn.Concat("Concat(",A1)</f></c>'
    + '<c r="D1"><f>IFERROR(_xludf.CONCAT(A1),"missing")</f></c>'
    + '<c r="E1"><f t="shared" si="0" ref="E1:F1">IFERROR(Concat(A1),42)</f></c>'
    + '<c r="F1"><f t="shared" si="0"/></c></row></sheetData>';
  const book = await read({ sheet, workbook: '<fileVersion appName="xl" lastEdited="6"/>'
    + '<definedNames><definedName name="Old">Concat(One!A1)</definedName></definedNames>' });
  for (const copy of [book, await again(book)]) {
    expect(copy.names[0]?.formula).toBe('_xludf.Concat(One!A1)');
    const grid = copy.sheets[0]!.grid;
    expect(grid.cell(0, 1)).toMatchObject({ formula: '_xludf.Concat("C",A1,"QueryPage")', value: { error: '#VALUE!' } });
    expect(grid.cell(0, 2)?.formula?.toUpperCase()).toBe('CONCAT("CONCAT(",A1)');
    const calc = new Calculation(copy, { all: true });
    await calc.finish();
    expect([2, 3, 4, 5].map((i) => calc.value(0, 0, i))).toEqual(['Concat(3', 'missing', 42, 42]);
  }
  // Some other producers omit the prefixes even for the built-in.
  expect((await read({ sheet })).sheets[0]!.grid.cell(0, 1)?.formula).toBe('Concat("C",A1,"QueryPage")');
});

test('an overlong formula survives Excel removing the UDF prefix, without undoing a later edit (tdf#139974)', async () => {
  const formula = Array(1564).fill('1234567890').join('+'), value = 1930864179960;
  const book = withGrid((grid) => grid.cell(0, 0, { formula, value }));
  const part = await partOf(book, '/xl/worksheets/sheet1.xml');
  const data = part.match(/<sheetData>.*?<\/sheetData>/s)![0];
  const shown = 'IFERROR(_xludf.DUMMYFUNCTION(),1930864179960)';
  expect(data).toContain('<f>' + shown + '</f>');
  expect(data).toContain('>' + formula + '</formula>');
  const get = async (sheet: string) => (await read({ sheet })).sheets[0]!.grid.cell(0, 0);
  expect(await get(data)).toMatchObject({ formula, value });
  expect(await get(data.replace('_xludf.', ''))).toMatchObject({ formula, value });
  expect(await get(data.replace(shown, '10+1'))).toMatchObject({ formula: '10+1' });
  expect((await get(data.replace('(),1930864179960)', '(),99)')))?.formula).not.toBe(formula);
  expect((await get(data.replace(formula, '11+12')))?.formula).not.toBe('11+12');
  expect((await get(data.replace('urn:tenoffice:', 'urn:other:')))?.formula).not.toBe(formula);
});

test('a NUL is never written inside an Excel formula, even in a cached fallback', async () => {
  const formula = 'LEN("a\0b")';
  const book = withGrid((grid) => {
    grid.cell(0, 0, { formula, value: 3 });
    grid.cell(1, 0, { formula: 'LEN(FORMULA(A1))', value: 'text\0here' });
    grid.cell(2, 0, { formula: 'LEN("_x0000_")', value: 7 });
  });
  const xml = await partOf(book, '/xl/worksheets/sheet1.xml');
  expect(xml).toContain('<f>IFERROR(_xludf.DUMMYFUNCTION(),3)</f>');
  expect(xml).toContain('<f>IFERROR(_xludf.DUMMYFUNCTION("LEN(FORMULA(A1))"),"texthere")</f>');
  expect(xml).toContain('<f>LEN("_x005F_x0000_")</f>');
  const grid = (await again(book)).sheets[0]!.grid;
  expect(grid.cell(0, 0)).toMatchObject({ formula, value: 3 });
  expect(grid.cell(1, 0)).toMatchObject({ formula: 'LEN(FORMULA(A1))', value: 'text\0here' });
  expect(grid.cell(2, 0)?.formula).toBe('LEN("_x0000_")');
});

test('unsupported calls with scalar results retain them through Excel recalculation', async () => {
  const formula = 'LEN(FORMULA(A1))', values = [17204, 'a&"b"', false, undefined, 'x'.repeat(256), { error: '#N/A' }] as const;
  const book = withGrid((grid) => values.forEach((value, row) =>
    grid.cell(row, 0, { formula, ...(value !== undefined && { value }) })));
  const xml = await partOf(book, '/xl/worksheets/sheet1.xml');
  expect(xml).toContain('IFERROR(_xludf.DUMMYFUNCTION("LEN(FORMULA(A1))"),17204)');
  expect(xml).toContain('IFERROR(_xludf.DUMMYFUNCTION("LEN(FORMULA(A1))"),"a&amp;""b""")');
  expect(xml).toContain('IFERROR(_xludf.DUMMYFUNCTION("LEN(FORMULA(A1))"),FALSE)');
  expect(xml.match(/<f>IFERROR/g)).toHaveLength(3);
  expect(xml).not.toContain('urn:tenoffice:spreadsheet:formula:1');
  const saved = (await again(book)).sheets[0]!.grid;
  values.forEach((value, row) => {
    expect(saved.cell(row, 0)?.formula).toBe(formula);
    expect(saved.cell(row, 0)?.value).toEqual(value);
  });
});

test('a cell extension protects the full source including special characters and never carries over to other cells', async () => {
  const formula = 'LEN("' + 'a&_x000d_<>'.repeat(900) + '")';
  const book = withGrid((grid) => {
    grid.cell(0, 0, { formula, value: '"<&"' });
    grid.cell(0, 1, { formula: 'B2+1', value: 5 });
    grid.cell(0, 2, { formula, value: false });
    grid.cell(0, 3, { formula });
  });
  const saved = (await again(book)).sheets[0]!.grid;
  expect(saved.cell(0, 0)).toMatchObject({ formula, value: '"<&"' });
  expect(saved.cell(0, 1)).toMatchObject({ formula: 'B2+1', value: 5 });
  expect(saved.cell(0, 2)).toMatchObject({ formula, value: false });
  expect(saved.cell(0, 3)?.formula).toBe(formula);
});

test('the usual workbook path can hold custom XML when the workbook is elsewhere', async () => {
  const main = '/xl/workbook.xml', moved = '/xl/other/workbook.xml', sheet = '/xl/worksheets/sheet1.xml';
  const book = await read({ more(file) {
    file.set(moved, file.type(main), file.data(main)!);
    file.delete(main);
    file.unrelate('', 'rId1');
    file.relate('', 'officeDocument', moved);
    file.relate(moved, 'worksheet', sheet);
    file.set(main, 'application/xml', '<custom/>');
    file.relate(moved, 'customXml', main);
  } });
  const saved = Package.read(await xlsx.write!(book)), root = saved.related('', 'officeDocument')!;
  expect(saved.xml(root)?.name).toBe('x:workbook');
  expect(saved.xml(saved.related(root, 'worksheet')!)?.name).toBe('x:worksheet');
  expect(saved.xml(saved.related(root, 'customXml')!)?.name).toBe('custom');
});

test('private references distinguish a sheet from the custom XML at its usual path', async () => {
  const main = '/xl/workbook.xml', sheet = '/xl/other/sheet1.xml', custom = '/xl/worksheets/sheet1.xml', index = '/customXml/index.xml';
  const book = await read({ more(file) {
    file.set(sheet, file.type(custom), file.data(custom)!);
    file.unrelate(main, 'rId1');
    file.relate(main, 'worksheet', sheet, { id: 'rId1' });
    file.set(custom, 'application/xml', '<custom/>');
    file.set(index, 'application/xml', '<index/>');
    file.relate(main, 'customXml', index);
    const uri = 'https://example.org/relationships/ref';
    file.relate(index, 'ref', sheet, { uri, id: 'rId1' });
    file.relate(index, 'ref', custom, { uri, id: 'rId2' });
  } });
  const saved = Package.read(await xlsx.write!(book));
  expect(saved.relationship(index, 'rId1')?.target).toBe(saved.related(main, 'worksheet'));
  expect(saved.xml(saved.relationship(index, 'rId2')!.target)?.name).toBe('custom');
});

test('cells of every type', async () => {
  const {
    sheets: [sheet],
  } = await read({
    strings: `<sst ${MAIN}><si><t>shared</t></si><si><r><t>a</t></r><r><rPr><b/></rPr><t>b</t></r></si></sst>`,
    sheet: `<sheetData><row r="2"><c r="A2"><v>1.5</v></c><c r="B2" t="s"><v>0</v></c><c r="C2" t="b"><v>1</v></c><c r="D2" t="e"><v>#N/A</v></c>
      <c r="E2" t="inlineStr"><is><t>inline</t></is></c><c r="F2" t="str"><f>A1&amp;"x"</f><v>x_x000D_</v></c><c r="G2" t="d"><v>2024-01-02</v></c></row></sheetData>`,
  });
  expect(cells(sheet!).map(([, column, cell]) => [column, cell])).toEqual([
    [0, { value: 1.5 }], [1, { value: 'shared' }], [2, { value: true }], [3, { value: { error: '#N/A' } }],
    [4, { value: 'inline' }], [5, { value: 'x\r', formula: 'A1&"x"' }], [6, { value: 45293 }],
  ]);
});

test('cells and rows without places come after those before them', async () => {
  const {
    sheets: [sheet],
  } = await read({
    sheet:
      '<sheetData><row><c><v>1</v></c><c><v>2</v></c></row><row r="5"><c r="C5"><v>3</v></c><c><v>4</v></c></row><row><c><v>5</v></c></row></sheetData>',
  });
  expect(cells(sheet!).map(([row, column, { value }]) => [row, column, value])).toEqual([
    [0, 0, 1],
    [0, 1, 2],
    [4, 2, 3],
    [4, 3, 4],
    [5, 0, 5],
  ]);
});

test('a place that is none is passed over', async () => {
  const {
    sheets: [sheet],
  } = await read({ sheet: '<sheetData><row r="2"><c r="1_2"><v>1</v></c><c r="4_2"><v>2</v></c></row></sheetData>' });
  expect(cells(sheet!).map(([row, column]) => [row, column])).toEqual([[1, 0], [1, 1]]);
});

test('in a sheet that hides its rows, those that the file has show', async () => {
  const {
    sheets: [sheet],
  } = await read({
    sheet:
      '<sheetFormatPr defaultRowHeight="15" zeroHeight="1"/><sheetData><row r="2"/><row r="3"><c r="A3"><v>1</v></c></row><row r="5" hidden="1"/></sheetData>',
  });
  expect([...sheet!.grid.rows()]).toEqual([[1, 2, { hidden: false }], [4, 1, { hidden: true }]]);
});

test('a cell that comes again without anything in it leaves what is there', async () => {
  const {
    sheets: [sheet],
  } = await read({ sheet: '<sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1"/><c r="A1"/><c r="A1"/></row></sheetData>' });
  expect(cells(sheet!)).toEqual([[0, 0, { value: 1 }]]);
});

test('a shared formula is each cell\'s own, also if the one it is shared from comes later', async () => {
  const {
    sheets: [sheet],
  } = await read({
    sheet:
      '<sheetData><row r="1"><c r="B1"><f t="shared" si="0"/></c></row><row r="2"><c r="B2"><f t="shared" si="0" ref="B1:B3">A2*$C$1</f></c></row><row r="3"><c r="B3"><f t="shared" si="0"/></c></row></sheetData>',
  });
  expect(cells(sheet!).map(([, , { formula }]) => formula)).toEqual(['A1*$C$1', 'A2*$C$1', 'A3*$C$1']);
});

test('rows know of thick borders, which take room in Excel', async () => {
  const fill = (grid: GridBuilder): void => { grid.rows(1, 1, { thickTop: true }); grid.rows(2, 2, { thickBottom: true, height: 20 }); grid.rows(4, 1, { thickTop: true, thickBottom: true }); };
  expect([...(await again(withGrid(fill))).sheets[0]!.grid.rows()]).toEqual([[1, 1, { thickTop: true }], [2, 2, { thickBottom: true, height: 20 }], [4, 1, { thickTop: true, thickBottom: true }]]);
});

test('hidden rows after one with cells stay hidden', async () => {
  const book = withGrid((grid) => {
    grid.cell(2, 0, { value: 1 });
    grid.rows(1, 5, { hidden: true });
  });
  expect(rows((await again(book)).sheets[0]!)).toEqual([[1, 5, { hidden: true }]]);
  expect((await partOf(book, '/xl/worksheets/sheet1.xml')).match(/<row /g)).toHaveLength(5);
});

test('sparse rows keep their column formats, empty values and formulas across grid chunks', async () => {
  const format = { number: '0.00' };
  const book = withGrid((grid) => {
    grid.rows(253, 7, { hidden: true });
    grid.cell(254, 1, { value: 0, format });
    grid.cell(255, 1, { value: false });
    grid.cell(255, 27, { value: '' });
    grid.cell(256, 1, { formula: 'AB256', value: '' });
    grid.cell(257, 1, { formula: 'B255+1' });
    grid.cell(257, 27, { format });
    grid.cell(1024, 0, { value: 'alpha' });
  });
  const sheet = (await again(book)).sheets[0]!;
  expect(rows(sheet)).toEqual([[253, 7, { hidden: true }]]);
  expect(cells(sheet)).toEqual(cells(book.sheets[0]!));
  const xml = await partOf(book, '/xl/worksheets/sheet1.xml');
  expect([...xml.matchAll(/<row r="(\d+)"/g)].map((m) => Number(m[1]))).toEqual([254, 255, 256, 257, 258, 259, 260, 1025]);
});

test('control characters and what looks like their escape survive', async () => {
  const value = 'a\x01b_x0041_ \n', book = withGrid((grid) => {
    grid.cell(0, 0, { value });
    grid.cell(1, 0, { value, formula: `"${value}"` });
  });
  const { grid } = (await again(book)).sheets[0]!;
  expect([grid.cell(0, 0), grid.cell(1, 0)]).toEqual([{ value }, { value, formula: `"${value}"` }]);
});

test('numbers that no file can hold become an error', async () => {
  expect((await again(withGrid((grid) => grid.cell(0, 0, { value: Infinity })))).sheets[0]!.grid.cell(0, 0)?.value).toEqual({
    error: '#NUM!',
  });
});

test('an array formula that spills says so in the metadata', async () => {
  const book = withGrid((grid) => grid.cell(0, 0, { formula: 'SEQUENCE(3)', array: 'A1:A3', dynamic: true, value: 1 }));
  expect((await again(book)).sheets[0]!.grid.cell(0, 0)).toEqual({
    formula: 'SEQUENCE(3)', array: 'A1:A3', dynamic: true, value: 1,
  });
  expect(await partOf(book, '/xl/metadata.xml')).toContain('XLDAPR');
});

test('Excel recognizes its calculation version and features after an unchanged XLSX or XLSB save', async () => {
  // The source version and feature list are from Excel 16.0 build 20326.
  const version = '<fileVersion appName="xl" lastEdited="7" lowestEdited="7" rupBuild="30326"/>';
  const features = '<extLst><ext uri="{B58B0392-4F1F-4190-BB64-5DF3571DCE5F}" xmlns:xcalcf="http://schemas.microsoft.com/office/spreadsheetml/2018/calcfeatures">'
    + '<xcalcf:calcFeatures><xcalcf:feature name="microsoft.com:RD"/><xcalcf:feature name="microsoft.com:LET_WF"/></xcalcf:calcFeatures></ext></extLst>';
  const part = '/xl/workbook.xml';
  const source = async (settings: string, before = version) => {
    const file = Package.read(pack({ workbook: settings + features }));
    file.set(part, file.type(part), decodeXml(file.data(part)!).replace('<sheets>', before + '<sheets>'));
    return xlsx.read!(file.write());
  };
  const saved = await source('<calcPr calcId="191029"/>');
  for (const codec of [xlsx, xlsb]) {
    const copy = await codec.read!(await codec.write!(saved));
    const xml = await partOf(copy, part);
    expect(xml, codec.id).toContain('<fileVersion appName="xl"');
    expect(xml).toContain('rupBuild="30326"');
    expect(xml).toContain('calcId="191029"');
    expect(xml).toContain('name="microsoft.com:RD"');
    expect(xml).toContain('name="microsoft.com:LET_WF"');
    const first = copy.sheets[0]!;
    const changed = { ...copy, sheets: [{ ...first, grid: first.grid.edited({ cells: [[0, 0, { value: 42 }]] }) }] };
    expect(await partOf(changed, part)).not.toMatch(/fileVersion|calcId=/);
  }
  for (const other of [
    await source('<calcPr calcId="191029" calcCompleted="0"/>'), await source('<calcPr/>'),
    await source('<calcPr calcId="191029"/>', ''), await source('<calcPr calcId="191029"/>', '<fileVersion appName="other"/>'),
  ]) expect(await partOf(other, part)).not.toMatch(/fileVersion|calcId=/);
});

test('an empty external cache differs from an absent one in XLS, XLSB and XLSX', async () => {
  // Excel 16.0 build 20326 with link updates disabled. An XCT with no
  // CRNs and an empty sheetData are both successful, empty snapshots.
  const checks = [
    '@A1', 'SUM(@A1:A2)', 'COUNT(@A1:A2)', 'COUNTA(@A1:A2)', 'IFERROR(@A1,42)', 'ROW(@A1)', 'COLUMN(@B1)',
    'ISREF(@A1)', 'ISBLANK(@A1)', 'INDEX(@A1:A2,1)', 'SUMIF(@A1:A2,1)', 'COUNTBLANK(@A1:A2)', '@A2', '@B2', '@Z1',
  ];
  const lost = ['#REF!', '#REF!', 0, 2, 42, 1, 2, true, false, '#REF!', '#VALUE!', '#VALUE!', '#REF!', '#REF!', '#REF!'];
  const sheets: NonNullable<Workbook['externals']>[number]['sheets'] = [
    { name: 'Empty', cells: {} }, { name: 'Absent', cells: {}, lost: true }, { name: 'Known', cells: { A2: 20 } },
  ];
  const book = withGrid((grid) => sheets.forEach(({ name }, column) => checks.forEach((text, row) => {
    grid.cell(row, column, { formula: text.replaceAll('@', '[1]' + name + '!'), value: 99 });
  })));
  const original = { ...book, externals: [{ target: 'source.xls', sheets }] };
  const file = Package.read(await xlsx.write!(original)), part = '/xl/externalLinks/externalLink1.xml';
  const xml = decodeXml(file.data(part)!);
  expect(xml).toContain('<sheetData sheetId="1" refreshError="1"/>');
  file.set(part, file.type(part), xml.replace('<sheetData sheetId="1" refreshError="1"/>', ''));
  const loaded = await xlsx.read!(file.write());
  expect(loaded.externals?.[0]?.sheets).toEqual(sheets);
  for (const codec of [xls, xlsb, xlsx]) {
    const copy = await codec.read!(await codec.write!(loaded));
    expect(copy.externals?.[0]?.sheets, codec.id).toEqual(sheets);
    const calc = new Calculation(copy, { all: true });
    await calc.finish();
    const results = (column: number) => checks.map((_, row) => {
      const value = calc.value(0, row, column);
      return typeof value === 'object' ? value.error : value;
    });
    expect(results(0), codec.id).toEqual([0, 0, 0, 0, 0, 1, 2, true, true, 0, '#VALUE!', '#VALUE!', 0, 0, 0]);
    expect(results(1), codec.id).toEqual(lost);
    expect(results(2), codec.id).toEqual([0, 20, 1, 1, 0, 1, 2, true, true, 0, '#VALUE!', '#VALUE!', 20, 0, 0]);
  }
});

test('Excel refreshes marked cells individually on open and refreshes a whole fixed array only for aca', async () => {
  // Excel 16.0 build 20326, with each saved result set to 99 and the workbook's calcId unchanged.
  const book = await read({ sheet: `<sheetData>
    <row r="1"><c r="A1"><v>5</v></c>
      <c r="B1"><f ca="0">$A$1*2</f><v>99</v></c>
      <c r="D1"><f t="array" ref="D1:D2">{23;29}</f><v>99</v></c>
      <c r="E1"><f t="array" ref="E1:E2" ca="1">{31;37}</f><v>99</v></c>
      <c r="F1"><f t="array" ref="F1:F2" aca="true">{41;43}</f><v>99</v></c>
      <c r="G1"><f t="array" ref="G1:G2" ca="1" aca="1">{47;53}</f><v>99</v></c></row>
    <row r="2"><c r="B2"><f ca="true">$A$1*2</f><v>99</v></c>
      <c r="C2"><f>B2+1</f><v>99</v></c>
      <c r="D2"><v>99</v></c><c r="E2"><v>99</v></c><c r="F2"><v>99</v></c><c r="G2"><v>99</v></c></row>
  </sheetData>` });
  for (const codec of [xlsx, xlsb, xls]) {
    const copy = await codec.read!(await codec.write!(book));
    const calc = new Calculation(copy);
    await calc.finish();
    const values = (r: number) => Array.from({ length: 6 }, (_, c) => calc.value(0, r, c + 1));
    expect(values(0), codec.id).toEqual([99, undefined, 99, 31, 41, 47]);
    expect(values(1), codec.id).toEqual([10, 99, 99, 99, 43, 53]);
    const full = new Calculation(copy, { all: true });
    await full.finish();
    expect([full.value(0, 0, 1), full.value(0, 1, 2), full.value(0, 1, 4)]).toEqual([10, 11, 37]);
  }
});

test('a formula that is always worked out says so again', async () => {
  const sheet = '<sheetData><row r="1"><c r="A1"><f ca="1">MINE()</f><v>5</v></c><c r="B1"><f t="shared" ref="B1:C1" si="0" ca="1">A1*2</f><v>10</v></c><c r="C1"><f t="shared" si="0"/><v>20</v></c><c r="D1"><f ca="1"/><v>1</v></c></row></sheetData>',
    book = await read({ sheet });
  expect(await partOf(book, '/xl/worksheets/sheet1.xml')).toContain(
    '<c r="A1"><f ca="1">MINE()</f><v>5</v></c><c r="B1"><f ca="1">A1*2</f><v>10</v></c><c r="C1"><f>B1*2</f><v>20</v></c>',
  );
  expect((await again(book)).sheets).toEqual(book.sheets);
});

test('half of a pair of characters survives', async () => {
  expect(
    (await again(withGrid((grid) => grid.cell(0, 0, { value: 'a\ud801 \ud801\udc05 \udc05' })))).sheets[0]!.grid.cell(0, 0)
      ?.value,
  ).toBe('a\ud801 \ud801\udc05 \udc05');
});

// Rich values, of which cells have the numbers. `values` and `structures` are what is in the parts.
const RICH = 'http://schemas.microsoft.com/office/2017/06/relationships/',
  RELATIONS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const withRichValues =
  (
    count: number, values: string, structures: string,
    more: (part: (name: string, type: string, text: string) => string, file: Package) => void = () => undefined,
  ) =>
  (file: Package): void => {
    const xlrd = 'xmlns="http://schemas.microsoft.com/office/spreadsheetml/2017/richdata"',
      each = (make: (i: number) => string): string => Array.from({ length: count }, (_, i) => make(i)).join('');
    const part = (name: string, type: string, text: string): string => {
      file.set(`/xl/${name}.xml`, `application/vnd.ms-excel.${type.toLowerCase()}+xml`, text);
      file.relate('/xl/workbook.xml', type, `/xl/${name}.xml`, { uri: `${RICH}${type}` });
      return `/xl/${name}.xml`;
    };
    file.set(
      '/xl/metadata.xml',
      `${TYPE}.sheetMetadata+xml`,
      `<metadata ${MAIN} xmlns:xlrd="http://schemas.microsoft.com/office/spreadsheetml/2017/richdata"><metadataTypes count="1"><metadataType name="XLRICHVALUE"/></metadataTypes>
    <futureMetadata name="XLRICHVALUE" count="${count}">${each((i) => `<bk><extLst><ext uri="{3e2802c4-a4d2-4d8b-9148-e3be6c30e623}"><xlrd:rvb i="${i}"/></ext></extLst></bk>`)}</futureMetadata><valueMetadata count="${count}">${each((i) => `<bk><rc t="1" v="${i}"/></bk>`)}</valueMetadata></metadata>`,
    );
    file.relate('/xl/workbook.xml', 'sheetMetadata', '/xl/metadata.xml');
    part('richData/rdrichvalue', 'rdRichValue', `<rvData ${xlrd} count="${count}">${values}</rvData>`);
    part('richData/rdrichvaluestructure', 'rdRichValueStructure', `<rvStructures ${xlrd}>${structures}</rvStructures>`);
    more(part, file);
  };

test('errors of newer functions are found beside the cell, and stay so', async () => {
  const book = await read({
    sheet:
      '<sheetData><row><c t="e" vm="1"><f>_xlfn.SEQUENCE(9)</f><v>#VALUE!</v></c><c t="e"><v>#SPILL!</v></c></row></sheetData>',
    more: withRichValues(
      1, '<rv s="0"><v>1</v><v>8</v></rv>', '<s t="_error"><k n="colOffset" t="i"/><k n="errorType" t="i"/></s>',
    ),
  });
  expect(cells(book.sheets[0]!).map(([, , { value }]) => value)).toEqual([{ error: '#SPILL!' }, { error: '#SPILL!' }]);
  expect(await partOf(book, '/xl/worksheets/sheet1.xml')).toMatch(
    /<c r="A1" t="e" vm="1"><f>[^<]*<\/f><v>#VALUE!<\/v><\/c><c r="B1" t="e"><v>#SPILL!<\/v>/,
  );
  expect((await again(book)).sheets[0]!.grid.cell(0, 0)).toEqual(book.sheets[0]!.grid.cell(0, 0));
});

test('pictures in cells are found, those placed there and those of IMAGE()', async () => {
  const book = await read({
    sheet:
      '<sheetData><row><c t="e" vm="1"><v>#VALUE!</v></c><c t="e" vm="2"><f>_xlfn.IMAGE("https://example.com/b.png",,1)</f><v>#VALUE!</v></c></row></sheetData>',
    more: withRichValues(
      2, '<rv s="0"><v>0</v><v>5</v><v>A cat</v></rv><rv s="1"><v>0</v><v>1</v></rv>',
      '<s t="_localImage"><k n="_rvRel:LocalImageIdentifier" t="i"/><k n="CalcOrigin" t="i"/><k n="Text" t="s"/></s><s t="_webimage"><k n="WebImageIdentifier" t="i"/><k n="ImageSizing" t="i"/></s>',
      (part, file) => {
        const list = (name: string, type: string, text: string, picture: string): void => {
          file.set(`/xl/media/${picture}`, 'image/png', new Uint8Array([picture.length]));
          file.relate(part(name, type, text), 'image', `/xl/media/${picture}`, { id: 'rId1' });
        };
        list(
          'richData/richValueRel', 'richValueRel',
          `<richValueRels xmlns="http://schemas.microsoft.com/office/spreadsheetml/2022/richvaluerel" xmlns:r="${RELATIONS}"><rel r:id="rId1"/></richValueRels>`,
          'cat.png',
        );
        list(
          'richData/rdRichValueWebImage', 'rdRichValueWebImage',
          `<webImagesSrd xmlns="http://schemas.microsoft.com/office/spreadsheetml/2020/richdatawebimage" xmlns:r="${RELATIONS}"><webImageSrd><blip r:id="rId1"/></webImageSrd></webImagesSrd>`,
          'b.png',
        );
      },
    ),
  });
  const pictures = [{ media: 'cat.png', text: 'A cat' }, { media: 'b.png', size: 'fill' }];
  expect(cells(book.sheets[0]!).map(([, , { picture }]) => picture)).toEqual(pictures);
  expect(cells((await again(book)).sheets[0]!).map(([, , { picture }]) => picture)).toEqual(pictures);
});

test('a picture put into a cell is written, beside those that were there', async () => {
  const media = {
    'dog.png': { type: 'image/png', data: new Uint8Array([1]) },
    'cat.png': { type: 'image/png', data: new Uint8Array([2]) },
  };
  const dog = { media: 'dog.png', text: 'A dog' }, cat = { media: 'cat.png' };
  const first = await again({ ...withGrid((grid) => { for (const row of [0, 1]) grid.cell(row, 0, { picture: dog }); }), media });
  expect(cells(first.sheets[0]!).map(([, , { picture, value }]) => [picture, value])).toEqual([
    [dog, { error: '#VALUE!' }],
    [dog, { error: '#VALUE!' }],
  ]);
  expect(await partOf(first, '/xl/worksheets/sheet1.xml')).toMatch(/r="A1" t="e" vm="1"[^]*r="A2" t="e" vm="1"/);
  const { grid } = first.sheets[0]!, more = grid.edited({ cells: [[2, 0, { picture: cat }]] });
  const second = await again({
    ...first,
    media: { ...first.media, 'cat.png': media['cat.png'] },
    sheets: [{ ...first.sheets[0]!, grid: more }],
  });
  expect(cells(second.sheets[0]!).map(([, , { picture }]) => picture)).toEqual([dog, dog, cat]);
  expect(await partOf(second, '/xl/richData/rdrichvaluestructure.xml')).toMatch(/count="2"/); // with a text and without
});

test('readings above characters keep their font, though it gets another number', async () => {
  const fonts = ['Calibri', 'Unused', 'MS Gothic'].map((name) => `<font><sz val="6"/><name val="${name}"/></font>`).join('');
  const book = await read({
    styles: `<styleSheet ${MAIN}><fonts count="3">${fonts}</fonts></styleSheet>`,
    sheet:
      '<sheetData><row><c t="inlineStr" ph="1"><is><t>東京</t><rPh sb="0" eb="2"><t>トウキョウ</t></rPh><phoneticPr fontId="2" type="Hiragana"/></is></c></row></sheetData><phoneticPr fontId="2"/>',
  });
  const written = [
    await partOf(book, '/xl/styles.xml'),
    await partOf(book, '/xl/sharedStrings.xml'),
    await partOf(book, '/xl/worksheets/sheet1.xml'),
  ];
  expect(written[0]).toMatch(/<fonts count="2">/);
  expect(written[1]).toContain('<phoneticPr fontId="1" type="Hiragana"/></si>');
  expect(written[2]).toContain('<phoneticPr fontId="1"/>');
  expect(phoneticsOf(book.sheets[0]!.grid.cell(0, 0)?.extra)?.font).toEqual({ font: { latin: 'MS Gothic' }, size: 6 });
  expect((await again(book)).sheets).toEqual(book.sheets);
});

test('a reading in a font that is not there has the first one', async () => {
  const book = await read({
    styles: `<styleSheet ${MAIN}><fonts count="1"><font><sz val="9"/><name val="Arial"/></font></fonts></styleSheet>`,
    sheet: '<sheetData/><phoneticPr fontId="7"/>',
  });
  expect(book.sheets[0]!.extra).toContain('<x:name val="Arial"/>');
  expect((await again(book)).sheets).toEqual(book.sheets);
});

test('the macro of a drawing is of this workbook, unless it says otherwise', async () => {
  const names = ['Refresh', 'Module1.Refresh', '[1]!Refresh'], drawings = names.map((macro, i): SheetDrawing => ({
    anchor: { x: 0, y: 0, width: 9, height: 9 }, macro, drawing: { type: 'shape', id: String(i + 1), geometry: { preset: 'rect' } },
  }));
  const book = createWorkbook({ sheets: [{ name: 'One', drawings }] });
  const xml = await partOf(book, '/xl/drawings/drawing1.xml');
  expect([...xml.matchAll(/macro="([^"]*)"/g)].map(([, macro]) => macro)).toEqual(['[0]!Refresh', 'Module1.Refresh', '[1]!Refresh']);
  expect((await again(book)).sheets[0]!.drawings!.map(({ macro }) => macro)).toEqual(names);
});

test('a sheet of macros has the root that Excel looks for', async () => {
  const book = createWorkbook({ sheets: [{ name: 'Macro', type: 'macro' }] });
  expect(await partOf(book, '/xl/macrosheets/sheet1.xml', xlsm)).toMatch(
    /<xm:macrosheet [^>]*xmlns="http:\/\/schemas.openxmlformats.org\/spreadsheetml\/2006\/main"/,
  );
});

test('an unknown mark of an ignored error is not written without its namespace', async () => {
  const book = await read({
    sheet:
      '<sheetData/><ignoredErrors><ignoredError sqref="A1" xmlns:q="urn:q" q:odd="1" numberStoredAsText="1"/></ignoredErrors>',
  });
  expect(book.sheets[0]!.ignoredErrors).toEqual([{ ranges: 'A1', kinds: ['numberStoredAsText'] }]);
});

test('a solid fill of a conditional format has its color in the background', async () => {
  const {
    sheets: [sheet],
    ...book
  } = await read({
    styles: `<styleSheet ${MAIN}><dxfs count="1"><dxf><fill><patternFill><bgColor rgb="FFFF0000"/></patternFill></fill></dxf></dxfs></styleSheet>`,
    sheet:
      '<sheetData/><conditionalFormatting sqref="A1:A9"><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>5</formula></cfRule></conditionalFormatting>',
  });
  expect(sheet!.conditions![0]!.format?.fill).toEqual({ type: 'pattern', pattern: 'solid', color: { rgb: 'FF0000' } });
  expect((await again({ ...book, sheets: [sheet!] })).sheets[0]!.conditions).toEqual(sheet!.conditions);
});

test('what the styles have in two versions counts once, as Hancom Office writes it', async () => {
  const twice = (element: string) => `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:hs="urn:hs" Requires="hs">${element}</mc:Choice><mc:Fallback>${element}</mc:Fallback></mc:AlternateContent>`;
  const font = (size: number) => `<font><sz val="${size}"/><name val="Arial"/></font>`, xf = (id: number) => `<xf numFmtId="0" fontId="${id}" fillId="0" borderId="0" xfId="0" applyFont="1"/>`;
  const { sheets: [sheet] } = await read({
    styles: `<styleSheet ${MAIN}><fonts count="3">${font(10)}${twice(font(20))}${font(30)}</fonts><cellStyleXfs count="1">${xf(0)}</cellStyleXfs><cellXfs count="3">${xf(0)}${twice(xf(1))}${xf(2)}</cellXfs></styleSheet>`,
    sheet: '<sheetData><row r="1"><c r="A1" s="1"><v>1</v></c><c r="B1" s="2"><v>2</v></c></row></sheetData>',
  });
  expect([0, 1].map((column) => sheet!.grid.cell(0, column)!.format!.font!.size)).toEqual([20, 30]);
});

test('a note keeps the size and place of its box, and one where it always is has none', async () => {
  const text = richText('Hello');
  const box = { from: { cell: 'D4', dx: 0, dy: 0 }, to: { cell: 'H9', dx: 7.5, dy: 3 } };
  const plain = { id: 'note1', cell: 'A1', author: 'Someone', text },
    placed = { id: 'note2', cell: 'B2', author: 'Someone', text, box, visible: true };
  expect((await again(withGrid(() => {}, { comments: [plain, placed] }))).sheets[0]!.comments).toEqual([plain, placed]);
});

test('a note in a shape of its own keeps that', async () => {
  const vml = `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
    <v:roundrect id="_x0000_s1025" style="position:absolute;visibility:hidden" arcsize="10923f" fillcolor="infoBackground"><v:textbox style="mso-direction-alt:auto"/>
    <x:ClientData ObjectType="Note"><x:Anchor>5, 6, 2, 3, 9, 1, 8, 4</x:Anchor><x:AutoFill>False</x:AutoFill><x:Row>1</x:Row><x:Column>0</x:Column></x:ClientData></v:roundrect></xml>`;
  const book = await read({ sheet: '<sheetData/><legacyDrawing r:id="rId2"/>', more: (file) => {
    file.set(
      '/xl/comments1.xml',
      `${TYPE}.comments+xml`,
      `<comments ${MAIN}><authors><author>Me</author></authors><commentList><comment ref="A2" authorId="0"><text><t>Hi</t></text></comment></commentList></comments>`,
    );
    file.set('/xl/drawings/vmlDrawing1.vml', 'application/vnd.openxmlformats-officedocument.vmlDrawing', vml);
    file.relate('/xl/worksheets/sheet1.xml', 'comments', '/xl/comments1.xml');
    file.relate('/xl/worksheets/sheet1.xml', 'vmlDrawing', '/xl/drawings/vmlDrawing1.vml', { id: 'rId2' });
  } });
  const [comment] = book.sheets[0]!.comments!;
  expect(comment!.box).toEqual({ from: { cell: 'F3', dx: 4.5, dy: 2.25 }, to: { cell: 'J9', dx: 0.75, dy: 3 } });
  expect(comment!.extra).toMatch(/^<v:roundrect(?!.*(?:visibility|ClientData))/);
  expect(await partOf(book, '/xl/drawings/vmlDrawing1.vml')).toMatch(/<v:roundrect [^>]*visibility:hidden.*<x:Row>1<\/x:Row>/);
  expect((await again(book)).sheets[0]!.comments).toEqual(book.sheets[0]!.comments);
});

test('the names of parts are those of the ids, and ids that are no numbers get a free one', async () => {
  const book = createWorkbook({ sheets: [{ name: 'a' }, { name: 'b' }] }), [first, second] = book.sheets;
  const file = Package.read(await xlsx.write!({ ...book, sheets: [{ ...first!, id: 'new' }, { ...second!, id: '1' }] }));
  expect(decodeXml(file.data('/xl/workbook.xml')!)).toMatch(/name="a" sheetId="2".*name="b" sheetId="1"/);
  expect([file.has('/xl/worksheets/sheet1.xml'), file.has('/xl/worksheets/sheet2.xml')]).toEqual([true, true]);
});

test('macros stay in files that may have them, and only there', async () => {
  const book = await read({ more: (file) => {
    file.set('/xl/vbaProject.bin', 'application/vnd.ms-office.vbaProject', Uint8Array.of(1, 2, 3));
    file.set('/xl/attachedToolbars.bin', 'application/vnd.ms-excel.attachedToolbars', Uint8Array.of(1));
    file.relate('/xl/workbook.xml', 'attachedToolbars', '/xl/attachedToolbars.bin', {
      uri: 'http://schemas.microsoft.com/office/2006/relationships/attachedToolbars',
    });
    file.relate('/xl/workbook.xml', 'vbaProject', '/xl/vbaProject.bin', {
      uri: 'http://schemas.microsoft.com/office/2006/relationships/vbaProject',
    });
  } });
  expect(Package.read(await xlsm.write!(book)).data('/xl/vbaProject.bin')).toEqual(Uint8Array.of(1, 2, 3));
  expect(Package.read(await xlsx.write!(book)).has('/xl/vbaProject.bin')).toBe(false);
  expect(Package.read(await xlsx.write!(book)).has('/xl/attachedToolbars.bin')).toBe(true); // as Excel does
});

test('parts are kept for the format they are written in, and not those that are stale at the first change', async () => {
  const part = (type: string, source: string) => ({ type, data: new Uint8Array(), from: { source, id: 'rId7', type: 'x' } });
  const parts = {
    '/xl/queryTables/a.xml': part('application/vnd.openxmlformats-officedocument.spreadsheetml.queryTable+xml', '/xl/workbook.xml'),
    '/xl/persons/b.xml': part('application/vnd.ms-excel.person+xml', '/xl/workbook.xml'),
  };
  const file = await writePackage(
    { ...createWorkbook(), kept: { format: 'xlsx', parts } },
    { type: 'x', macros: true },
    { extension: 'bin', read: () => undefined, put() {}, sheet() {}, strings() {} },
  );
  expect([file.has('/xl/queryTables/a.xml'), file.has('/xl/persons/b.xml')]).toEqual([false, true]);
  const book = await read({ more: (file) => {
    file.set('/xl/worksheets/binaryIndex1.bin', 'application/vnd.ms-excel.binIndexWs', new Uint8Array(4));
    file.relate('/xl/worksheets/sheet1.xml', 'xlBinaryIndex', '/xl/worksheets/binaryIndex1.bin');
  } });
  expect(book.kept).toBeUndefined();
});

test('what the model does not know is written where it stood', async () => {
  const book = await read({
    sheet:
      '<sheetData/><scenarios current="0"><scenario name="Best"><inputCells r="A1" val="1"/></scenario></scenarios><pageMargins left="1" right="1" top="1" bottom="1" header="0.5" footer="0.5"/>',
  });
  expect(await partOf(book, '/xl/worksheets/sheet1.xml')).toMatch(
    /<sheetData\/><scenarios current="0"><scenario name="Best"><inputCells r="A1" val="1"\/><\/scenario><\/scenarios><pageMargins/,
  );
});

test('a filter needs no name of its own', async () => {
  const book = await read({
    sheet: '<sheetData/><autoFilter ref="A1:B9"/>',
    workbook:
      '<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">One!$A$1:$B$9</definedName></definedNames>',
  });
  expect(book.names).toEqual([]);
  expect(await partOf(book, '/xl/workbook.xml')).toContain(
    '<definedName name="_xlnm._FilterDatabase" hidden="1" localSheetId="0">One!$A$1:$B$9</definedName>',
  );
});

test('links that are damaged cost only what they lead to', async () => {
  const whole = readZip(pack({ sheet: '<sheetData><row><c><v>1</v></c></row></sheetData><drawing r:id="rId1"/>' }));
  const data = writeZip([
    ...[...whole].map(([name, entry]) => ({ name, data: entry.read() })),
    { name: 'xl/worksheets/_rels/sheet1.xml.rels', data: new TextEncoder().encode('<Relationships<') },
  ]);
  expect((await xlsx.read!(data)).sheets[0]!.grid.cell(0, 0)?.value).toBe(1);
});

test('a sheet that is damaged costs only itself', async () => {
  const warnings: string[] = [];
  const book = await xlsx.read!(pack({ sheet: '<sheetData><row><c><v>1</v></c>' }), {
    onWarning: ({ where }) => warnings.push(where ?? ''),
  });
  expect(book.sheets.map(({ name }) => name)).toEqual(['One']);
  expect(warnings).toContain('/xl/worksheets/sheet1.xml');
});

test('what a table says of a column beyond the model stays with it, however its name is escaped', async () => {
  const book = await read({
    sheet: '<sheetData/><tableParts count="1"><tablePart r:id="rId9"/></tableParts>',
    more: (file) => {
      file.set(
        '/xl/tables/table1.xml',
        `${TYPE}.table+xml`,
        `<table ${MAIN} id="1" name="T" displayName="T" ref="A1:B3" totalsRowShown="0" insertRow="0"><autoFilter ref="A1:B3"/><tableColumns count="2"><tableColumn id="1" name="a"/><tableColumn id="2" name="b_x000a_c" dataCellStyle="Date"/></tableColumns></table>`,
      );
      file.relate('/xl/worksheets/sheet1.xml', 'table', '/xl/tables/table1.xml', { id: 'rId9' });
    },
  });
  expect(book.sheets[0]!.tables?.[0]?.columns.map(({ name }) => name)).toEqual(['a', 'b\nc']);
  expect(await again(book)).toEqual(book);
  expect(await partOf(book, '/xl/tables/table1.xml')).toMatch(/name="b_x000a_c"[^>]* dataCellStyle="Date"/);
});

test('the shapes on a chart stay when the next sheet has a drawing, and controls when one before has notes', async () => {
  const chart: Chart = {
    plots: [{ id: 'p', type: 'pie' }],
    axes: [], series: [],
    shapes: [{ from: [0.25, 0.5], to: [0.75, 1], drawing: { id: '2', type: 'shape', name: 'Box' } }],
  };
  const drawing = (id: string): SheetDrawing => ({
    anchor: { from: { cell: 'A1', dx: 0, dy: 0 }, width: 100, height: 100 },
    drawing: { id, type: 'chart', name: 'Chart', chart },
  });
  const sheet = (name: string): Sheet => createSheet(name, name, undefined, { drawings: [drawing('2')] });
  const found = await again(createWorkbook({ sheets: [sheet('One'), sheet('Two'), sheet('Three')] }));
  for (const { drawings } of found.sheets)
    expect(drawings).toMatchObject([{ drawing: { chart: { shapes: [{ from: [0.25, 0.5], drawing: { name: 'Box' } }] } } }]);

  const vml = '<xml xmlns:v="urn:schemas-microsoft-com:vml"><v:shape id="button"/></xml>', kept = '/xl/drawings/vmlDrawing1.vml';
  const file = await read({ sheet: '<sheetData/><legacyDrawing r:id="rId9"/>', more: (target) => {
    target.set(kept, 'application/vnd.openxmlformats-officedocument.vmlDrawing', vml);
    target.relate('/xl/worksheets/sheet1.xml', 'vmlDrawing', kept, { id: 'rId9' });
  } });
  const noted: Sheet = createSheet('Notes', 'notes', undefined, {
    comments: [{ id: 'a', cell: 'A1', text: richText('a note') }],
  });
  const written = Package.read(await xlsx.write!({ ...file, sheets: [noted, ...file.sheets] }));
  const boxes = written.names.filter((name) => name.endsWith('.vml')).map((name) => decodeXml(written.data(name)!));
  expect(boxes.map((text) => [text.includes('button'), text.includes('Note')])).toEqual(
    expect.arrayContaining([
      [true, false],
      [false, true],
    ]),
  );
});

test('empty items of a named array become #N/A without changing strings or omitted function arguments', async () => {
  const values = ['{1,,3}', '{, 2;3,}', '{"a,,b",,3}', 'IF(TRUE,,1)', '{1,,3;4,5}'];
  const book = { ...createWorkbook(), names: values.map((formula, i) => ({ name: 'Sample_' + i, formula })) };
  const result = await again(book);
  expect(result.names.map((name) => name.formula)).toEqual([
    '{1,#N/A,3}', '{#N/A, 2;3,#N/A}', '{"a,,b",#N/A,3}', 'IF(TRUE,,1)', '{1,,3;4,5}',
  ]);
});

test('the Japanese era survives the extended number format and its language-free fallback', async () => {
  const code = '[$-ja-JP-x-gannen]ggge"年"m"月"d"日";@';
  const book = withGrid((grid) => grid.cell(0, 0, { value: 45440, format: { number: code } }));
  const styles = await partOf(book, '/xl/styles.xml');
  expect(styles).toMatch(/<styleSheet [^>]*mc:Ignorable="x16r2"/);
  expect(styles).toContain('xmlns:x16r2="http://schemas.microsoft.com/office/spreadsheetml/2015/02/main"');
  expect(styles).toContain('formatCode="[$]ggge');
  expect(styles).toContain('x16r2:formatCode16="[$-ja-JP-x-gannen]ggge');
  expect((await again(book)).sheets[0]!.grid.cell(0, 0)?.format?.number).toEqual(code);
});

test('an era used only in a differential format also declares the extension on the stylesheet', async () => {
  const book = createWorkbook(), number = '[$-ja-JP-x-gannen]ggge';
  expect(await partOf(book, '/xl/styles.xml')).not.toContain('x16r2');
  const styles = await partOf({ ...book, differentials: [{ number }] }, '/xl/styles.xml');
  expect(styles).toMatch(/<styleSheet [^>]*mc:Ignorable="x16r2"/);
  expect(styles.match(/mc:Ignorable=/g)).toHaveLength(1);
  expect(styles).toMatch(/<dxf><numFmt [^>]*x16r2:formatCode16=/);
});

test('x12ac validation lists preserve a comma within a choice and offer a fallback for older readers', async () => {
  const validation = (cell: string, uri: string) => `<dataValidation type="list" sqref="${cell}">
    <mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:v="${uri}">
      <mc:Choice Requires="v"><v:list>1,"2,3",4</v:list></mc:Choice>
      <mc:Fallback><formula1>"1,2,3,4"</formula1></mc:Fallback>
    </mc:AlternateContent></dataValidation>`;
  const uri = 'http://schemas.microsoft.com/office/spreadsheetml/2011/1/ac';
  const book = await read({ sheet: `<sheetData/><dataValidations count="2">${validation('A1', uri)}${validation('B1', 'urn:other')}</dataValidations>` });
  const lists = book.sheets[0]!.validations;
  expect(lists?.map((rule) => rule.formulas[0])).toEqual(['"1,""2,3"",4"', '"1,2,3,4"']);
  const sheet = await partOf(book, '/xl/worksheets/sheet1.xml');
  expect(sheet).toContain(`xmlns:x12ac="${uri}"`);
  expect(sheet).toContain('<mc:Choice Requires="x12ac"><x12ac:list>1,"2,3",4</x12ac:list></mc:Choice>');
  expect(sheet).toContain('<mc:Fallback><formula1>"1,2,3,4"</formula1></mc:Fallback>');
  expect((await again(book)).sheets[0]!.validations).toEqual(lists);
});

test('long text uses Excel’s cell limit and retains the complete original on reopening', async () => {
  const messages: string[] = [], long = 'x'.repeat(40_000);
  const book = withGrid((grid) => grid.cell(0, 0, { value: long }), {
    validations: [{ type: 'any', ranges: 'A1', formulas: [], prompt: { show: true, title: long, message: 'fine' } }],
  });
  const { sheets: [sheet] } = await xlsx.read!(await xlsx.write!(book, { onWarning: ({ message }) => messages.push(message) }));
  const strings = await partOf(book, '/xl/sharedStrings.xml');
  expect(strings).toContain('<t>' + long.slice(0, 32_767) + '</t>');
  expect(sheet!.grid.cell(0, 0)?.value).toBe(long);
  expect(sheet!.validations?.[0]?.prompt).toEqual({ show: true, title: 'x'.repeat(32), message: 'fine' });
  expect(messages).toHaveLength(2);
});

test('one oversized shared string is backed up once, even across sheets and with an identical visible prefix', async () => {
  // POI poc-shared-strings.xlsx has nearly 12,000 cells using one megabyte of text.
  const prefix = 'a'.repeat(32_767), first = prefix + ' first', second = prefix + ' second';
  const book = withGrid((grid) => {
    for (let row = 0; row < 128; row++) grid.cell(row, 0, { value: first });
    grid.cell(0, 1, { value: second });
    grid.cell(0, 2, { value: prefix });
  });
  const saved = await xlsx.write!({ ...book, sheets: [...book.sheets, { ...book.sheets[0]!, name: 'Two' }] });
  const file = Package.read(saved);
  const sheet = decodeXml(file.data('/xl/worksheets/sheet1.xml')!), strings = decodeXml(file.data('/xl/sharedStrings.xml')!);
  expect(sheet.length).toBeLessThan(40_000);
  expect(strings.match(/<original key=/g)).toHaveLength(2);
  expect(strings).toContain('uniqueCount="1"');
  for (const { grid } of (await xlsx.read!(saved)).sheets) {
    expect([grid.cell(127, 0)?.value, grid.cell(0, 1)?.value, grid.cell(0, 2)?.value]).toEqual([first, second, prefix]);
  }
  const data = sheet.match(/<sheetData>.*?<\/sheetData>/s)![0].replace(/ ref="[^"]+"/, ' ref="missing"');
  const { grid } = (await read({ sheet: data, strings })).sheets[0]!;
  expect([grid.cell(0, 0)?.value, grid.cell(1, 0)?.value]).toEqual([prefix, first]);
});

test('an earlier workbook with the full original in the cell extension still opens', async () => {
  const prefix = 'q'.repeat(32_767);
  const sheet = '<sheetData><row r="1"><c r="A1" t="s"><v>0</v><extLst><ext uri="{BAE14C20-2380-40AF-A282-EF0471423DEE}">' +
    '<original xmlns="urn:tenoffice:spreadsheet:text:1"><x:si xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<x:t>' + prefix + ' end</x:t></x:si></original></ext></extLst></c></row></sheetData>';
  const strings = `<sst ${MAIN}><si><t>${prefix}</t></si></sst>`;
  expect((await read({ sheet, strings })).sheets[0]!.grid.cell(0, 0)?.value).toBe(prefix + ' end');
});

test('a long original must never replace an edited string, formula, or unrelated cell', async () => {
  const prefix = 'a'.repeat(32_766), text = prefix + '😀 & <b> _x0041_\nend';
  const book = withGrid((grid) => {
    grid.cell(0, 0, { value: text });
    grid.cell(1, 0, { value: prefix });
  });
  const sheet = (await partOf(book, '/xl/worksheets/sheet1.xml')).match(/<sheetData>.*?<\/sheetData>/s)![0];
  const strings = await partOf(book, '/xl/sharedStrings.xml');
  expect(strings).toContain('<t>' + prefix + '</t>');
  const saved = (await read({ sheet, strings })).sheets[0]!.grid;
  expect(saved.cell(0, 0)?.value).toBe(text);
  expect(saved.cell(1, 0)?.value).toBe(prefix);
  const changed = 'b' + prefix.slice(1);
  expect((await read({ sheet, strings: strings.replace(prefix, changed) })).sheets[0]!.grid.cell(0, 0)?.value).toBe(changed);
  const formula = sheet.replace('<v>0</v>', '<f>A2</f><v>0</v>');
  expect((await read({ sheet: formula, strings })).sheets[0]!.grid.cell(0, 0)).toMatchObject({ formula: 'A2', value: prefix });
  expect((await read({ sheet: sheet.replace('urn:tenoffice:', 'urn:other:'), strings })).sheets[0]!.grid.cell(0, 0)?.value).toBe(prefix);
});

test('an oversized rich cell retains its text runs without extending a cached formula result', async () => {
  const text = 'z'.repeat(32_767), rich = richText([paragraph([run(text), run('end', { bold: true })])]);
  const book = withGrid((grid) => {
    grid.cell(0, 0, { value: rich });
    grid.cell(1, 0, { formula: 'A1', value: text + 'tail' });
  });
  const { grid } = (await again(book)).sheets[0]!, value = grid.cell(0, 0)?.value;
  expect(isRichText(value) && plainText(value)).toBe(text + 'end');
  expect(value).toMatchObject({ blocks: [{ content: [{ text }, { text: 'end', props: { bold: true } }] }] });
  expect(grid.cell(1, 0)).toMatchObject({ formula: 'A1', value: text });
});

test('spaces at the ends of texts are marked, or others take them away', async () => {
  const text = await partOf(
    withGrid(
      (grid) => {
        grid.cell(0, 0, { formula: ' A2', value: ' x ' });
        grid.cell(1, 0, { value: ' y' });
      },
      { page: { headerFooter: { oddHeader: '&C a ' } } },
    ),
    '/xl/worksheets/sheet1.xml',
  );
  expect(text).toContain('<f xml:space="preserve"> A2</f><v xml:space="preserve"> x </v>');
  expect(text).toContain('<oddHeader xml:space="preserve">&amp;C a </oddHeader>');
});

test('whole columns and rows are written from the first cell to the last, as by Excel', async () => {
  const format = { font: { bold: true } }, rule = { type: 'duplicates' } as const;
  const book = createWorkbook({
    sheets: [{
      name: 'One', rows: [['a', 'b']], merges: ['5:6'],
      conditions: [{ ranges: 'B:B D2:D9', rule, format }], validations: [{ ranges: 'C:D', list: ['x'] }],
      links: [{ range: '9:9', link: { anchor: 'A1' } }], view: { active: 'B1', selection: 'B:B' },
    }],
  });
  const xml = await partOf(book, '/xl/worksheets/sheet1.xml');
  expect([...xml.matchAll(/(?:ref|sqref)="([^"]*)"/g)].map(([, ref]) => ref)).toEqual([
    'A1:B1', 'B1:B1048576', 'A5:XFD6', 'B1:B1048576 D2:D9', 'C1:D1048576', 'A9:XFD9',
  ]);
  const [{ merges, conditions, validations, links, view }, [one]] = [(await again(book)).sheets[0]!, book.sheets] as const;
  expect({ merges, conditions, validations, links, view }).toEqual({
    merges: one!.merges, conditions: one!.conditions, validations: one!.validations, links: one!.links, view: one!.view,
  });
});

test('styles that look the same keep their names, and what each of them applies', async () => {
  const font = { bold: true }, number = '0.0', format = { font, number }, cell = (style: string) => ({ value: 1, format: { style } });
  const book = createWorkbook({
    styles: { A: { format }, B: { format }, C: { format: { font }, applies: ['font'] }, D: { format: { number }, applies: ['number'] }, E: { format: { font }, applies: ['font'] } },
    sheets: [{ name: 'One', rows: [['A', 'B', 'C', 'D', 'E'].map(cell)] }],
  });
  const { styles, sheets } = await again(book);
  expect(styles).toEqual(book.styles);
  expect(cells(sheets[0]!)).toEqual(cells(book.sheets[0]!));
});
