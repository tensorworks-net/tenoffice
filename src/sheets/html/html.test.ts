import { describe, expect, test } from 'vitest';
import { paragraph, plainText, richText } from '../../core/text/text.ts';
import { createWorkbook } from '../create.ts';
import { gridOf, type GridData } from '../grid.ts';
import type { Sheet } from '../model.ts';
import { lostValue } from '../testing.ts';
import { html, readHtml, writeHtml } from './index.ts';

const sheetOf = (html: string): Sheet => readHtml(html).sheets[0]!;
const valuesOf = (html: string) => [...sheetOf(html).grid.cells()].map(([row, column, { value }]) => [row, column, value]);

describe('reading', () => {
  test('a table is cells, and what is typed as a number is one', () => {
    expect(valuesOf('<table><tr><th>a<th>b<tr><td>1,234.5<td>50%</table>')).toEqual([
      [0, 0, 'a'],
      [0, 1, 'b'],
      [1, 0, 1234.5],
      [1, 1, 0.5],
    ]);
  });

  test('cells over several rows and columns are merged, and push the others aside', () => {
    const sheet = sheetOf('<table><tr><td rowspan=2>a<td colspan=2>b<tr><td>c<td>d</table>');
    expect(sheet.merges).toEqual(['A1:A2', 'B1:C1']);
    expect([...sheet.grid.cells()].map(([row, column, { value }]) => [row, column, value])).toEqual([
      [0, 0, 'a'],
      [0, 1, 'b'],
      [1, 1, 'c'],
      [1, 2, 'd'],
    ]);
  });

  test('Excel compresses many empty or hidden rows into one table row of their combined height', () => {
    const { grid } = sheetOf('<table><tr><td>head</td></tr>' +
      '<tr style="display:none;mso-xlrowspan:6"><td></td></tr>' +
      '<tr style="height:1499880pt;mso-xlrowspan:99992"><td></td></tr>' +
      '<tr><td colspan=5 style="mso-ignore:colspan"></td><td>last</td></tr>' +
      '<![if supportMisalignedColumns]><tr height=0 style="display:none"><td width=64></td></tr><![endif]></table>');
    expect(grid.cell(99_999, 5)?.value).toBe('last');
    expect([...grid.rows()]).toEqual([[1, 6, { hidden: true }], [7, 99_992, { height: 15 }]]);
  });

  test('a table in a cell takes rows and columns of the sheet', () => {
    expect(valuesOf('<table><tr><td><table><tr><td>1<td>2<tr><td>3<td>4</table><td>x<tr><td>y<td>z</table>')).toEqual([
      [0, 0, 1],
      [0, 1, 2],
      [0, 2, 'x'],
      [1, 0, 3],
      [1, 1, 4],
      [2, 0, 'y'],
      [2, 2, 'z'],
    ]);
  });

  test('paragraphs beside tables are rows, in cells they are lines', () => {
    expect(valuesOf('<h1>Title</h1><p>Text<table><tr><td><p>one</p><p>two</p></table>after')).toEqual([
      [0, 0, 'Title'],
      [1, 0, 'Text'],
      [2, 0, 'one\ntwo'],
      [3, 0, 'after'],
    ]);
  });

  test('spaces and line breaks of the source are nothing', () => {
    expect(valuesOf('<table><tr><td> <div>a<br>b</div> <div>c</div> </table>')).toEqual([[0, 0, 'a\nb\nc']]);
    expect(valuesOf('<table><tr><td>\n  a\n   b <br>\n c&nbsp;d </td></tr></table>')).toEqual([[0, 0, 'a b\nc\xa0d']]);
  });

  test('styles become formats', () => {
    const { format } = sheetOf(
      '<style>.x{font-weight:700;background:#ff0;border:.5pt solid red;mso-number-format:"0\\.00"}</style><table><tr><td class=x align=center>5</table>',
    ).grid.cell(0, 0)!;
    expect(format).toMatchObject({
      number: '0.00',
      font: { bold: true },
      fill: { pattern: 'solid', color: { rgb: 'FFFF00' } },
      borders: { left: { style: 'thin', color: { rgb: 'FF0000' } } },
      align: { horizontal: 'center' },
    });
  });

  test('part of a text can look different', () => {
    expect(sheetOf('<table><tr><td>a<b>b</b></table>').grid.cell(0, 0)?.value).toMatchObject({
      blocks: [
        {
          content: [
            { text: 'a', props: {} },
            { text: 'b', props: { bold: true } },
          ],
        },
      ],
    });
  });

  test('what Excel says of a value counts more than the text', () => {
    const { grid } = sheetOf(
      '<table><tr><td x:num="0.123456" x:fmla="=A2*2">12%<td x:str>007<td style="mso-number-format:\'\\@\'">1/2</table>',
    );
    expect(grid.cell(0, 0)).toMatchObject({ value: 0.123456, formula: 'A2*2' });
    expect(grid.cell(0, 1)?.value).toBe('007');
    expect(grid.cell(0, 2)?.value).toBe('1/2');
  });

  test('so does what Google Sheets and Calc say', () => {
    const { grid } = sheetOf(
      `<table><tr><td data-sheets-value='{"1":3,"3":45322}' data-sheets-numberformat='{"1":5,"2":"d. mmm"}'>31. Jan<td data-sheets-value='{"1":3,"3":2}' data-sheets-formula="=R[0]C[-1]+1">2<td sdval="1.5" sdnum="1033;0;0.00">1.50</table>`,
    );
    expect(grid.cell(0, 0)).toEqual({ value: 45322, format: { number: 'd. mmm' } });
    expect(grid.cell(0, 1)).toEqual({ value: 2, formula: 'A1+1' });
    expect(grid.cell(0, 2)).toEqual({ value: 1.5, format: { number: '0.00' } });
  });

  test('formulas in the text of a page stay text', () => {
    expect(valuesOf('<table><tr><td>=1+1</table>')).toEqual([[0, 0, '=1+1']]);
  });

  test('links and pictures go along', () => {
    const { links, drawings } = sheetOf(
      '<table><tr><td><a href="https://example.com/">x</a><td><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width=40 height=20 alt=Dot></table>',
    );
    expect(links).toEqual([{ range: 'A1', link: { url: 'https://example.com/' } }]);
    expect(drawings).toMatchObject([
      { anchor: { from: { cell: 'B1' }, width: 30, height: 15 }, drawing: { type: 'picture', description: 'Dot' } },
    ]);
  });

  test('sheet pages can refer to pictures in their own folder in an Excel web archive', () => {
    const archive = new TextEncoder().encode(`MIME-Version: 1.0
Content-Type: multipart/related; boundary="archive"

--archive
Content-Type: text/html
Content-Location: file:///C:/book.htm

<link id=shLink href="book_files/sheet001.htm"><script>c_rgszSh[0]="Stock"</script>
--archive
Content-Type: text/html
Content-Location: file:///C:/book_files/sheet001.htm

<table><tr><td>Part</td><td><img src="photo.gif" width=24 height=16></td></tr></table>
--archive
Content-Type: image/gif
Content-Location: file:///C:/book_files/photo.gif
Content-Transfer-Encoding: base64

R0lGODlhAQABAAAAACw=
--archive--`);
    const { sheets, media } = readHtml(archive);
    expect(sheets).toMatchObject([{ name: 'Stock', drawings: [{ anchor: { from: { cell: 'B1' } }, drawing: { type: 'picture' } }] }]);
    expect(Object.values(media)).toMatchObject([{ type: 'image/gif' }]);
  });

  test('scripts, styles and what is not shown are left out', () => {
    expect(valuesOf('<script>x</script><table><tr><td>a<span style="display:none">b</span></table>')).toEqual([[0, 0, 'a']]);
  });
});

describe('writing', () => {
  const again = (data: GridData, rest: Partial<Sheet> = {}): Sheet =>
    sheetOf(writeHtml(createWorkbook({ sheets: [{ name: 'S', grid: gridOf(data), ...rest }] })));

  test('values and formulas come back', () => {
    const { grid } = again({
      cells: [
        [0, 0, { value: 'a<b' }],
        [0, 1, { value: 0.123456789, format: { number: '0%' } }],
        [1, 0, { value: true }],
        [1, 1, { value: 3, formula: 'A1&"x"' }],
        [2, 0, { value: '007' }],
        [2, 1, { value: { error: '#N/A' } }],
      ],
    });
    expect([...grid.cells()].map(([row, column, { value, formula }]) => [row, column, value, formula])).toEqual([
      [0, 0, 'a<b', undefined],
      [0, 1, 0.123456789, undefined],
      [1, 0, true, undefined],
      [1, 1, 3, 'A1&"x"'],
      [2, 0, '007', undefined],
      [2, 1, { error: '#N/A' }, undefined],
    ]);
    expect(grid.cell(0, 1)?.format?.number).toBe('0%');
  });

  test('a link over several cells is in each of them', () => {
    const cells = [[0, 0, { value: 'a' }], [0, 1, { value: 'b' }], [1, 0, { value: 'c' }]] as const, link = { url: 'https://example.com/' };
    expect(again({ cells }, { links: [{ range: 'A1:B1', link }] }).links).toEqual([{ range: 'A1', link }, { range: 'B1', link }]);
  });

  test('merged cells come back', () => {
    expect(again({ cells: [[0, 0, { value: 1 }], [2, 2, { value: 2 }]] }, { merges: ['A1:B2'] }).merges).toEqual(['A1:B2']);
  });

  test('hidden rows and columns are left out', () => {
    const { grid } = again({
      cells: [
        [0, 0, { value: 'a' }],
        [0, 1, { value: 'secret' }],
        [1, 0, { value: 'secret' }],
        [2, 0, { value: 'b' }],
      ],
      rows: [[1, 1, { hidden: true }]],
      columns: [[1, 1, { hidden: true }]],
    });
    expect([...grid.cells()].map(([row, column, { value }]) => [row, column, value])).toEqual([[0, 0, 'a'], [1, 0, 'b']]);
  });

  test('columns stay as wide as they are', () => {
    const cells = [
        [0, 0, { value: 'a' }],
        [0, 1, { value: 'b' }],
        [0, 2, { value: 'c' }],
      ] as const,
      columns = [
        [0, 1, { width: 20 }],
        [1, 1, { width: 90 / 7 }],
      ] as const;
    const page = writeHtml(
      createWorkbook({ sheets: [{ name: 'S', grid: gridOf({ cells: [...cells], columns: [...columns] }) }] }),
    );
    expect(page.match(/width:\d+px/g)).toEqual(['width:140px', 'width:90px', 'width:64px']);
    const { grid } = readHtml(page).sheets[0]!;
    expect([0, 1, 2].map((column) => grid.column(column)?.width)).toEqual([
      20,
      expect.closeTo(90 / 7, 3),
      expect.closeTo(64 / 7, 3),
    ]);
    // What Excel says of a column of 90 pixels
    expect(
      readHtml(
        "<table><col width=90 style='mso-width-source:userset;mso-width-alt:3291;width:68pt'><tr><td>a</table>",
      ).sheets[0]!.grid.column(0)?.width,
    ).toBeCloseTo(90 / 7, 2);
  });

  test('texts stay texts, with all of their spaces', () => {
    const texts = [' a  b ', 'a\tb', '#N/A', '007', 'x\n  y', 'plain text'];
    const book = createWorkbook({
        sheets: [{ name: 'S', grid: gridOf({ cells: texts.map((value, row) => [row, 0, { value }]) }) }],
      }),
      page = writeHtml(book);
    expect([...readHtml(page).sheets[0]!.grid.cells()].map(([, , { value }]) => value)).toEqual(texts);
    expect(page).toContain('<span style="mso-spacerun:yes">&nbsp;&nbsp;</span>b');
  });
});

// As Excel writes it, with less of what its scripts and shapes need.
const NOTED = `<table><tr><td>a<![if !supportAnnotations]><span class=msocomspan1><span class=msocomspan2 id="_anchor_1"><a class=msocomanch href="#_msocom_1" name="_msoanchor_1">[1]</a></span></span><![endif]><td>5<tr><td><td><a href="#_msocom_2">[2]</a></table>
<div style='mso-element:comment-list'><![if !supportAnnotations]><hr class=msocomhide align=left size=1 width="33%"><![endif]>
<div style='mso-element:comment'><![if !supportAnnotations]><div id="_com_1" class=msocomtxt><![endif]>
<div><![if !supportAnnotations]><a class=msocomhide href="#_msoanchor_1" name="_msocom_1">[1]</a><![endif]><!--[if gte mso 9]><xml><v:shape id="_x0000_s1025"><x:ClientData ObjectType="Note"><x:Row>0</x:Row><x:Column>0</x:Column><x:Author>Ann &amp; Co</x:Author></x:ClientData></v:shape></xml><![endif]-->
<div v:shape="_x0000_s1025" class=shape><b>Ann:</b><br>
  see below</div></div></div></div>
<div style='mso-element:comment'><div><a name="_msocom_2"></a><div class=shape>second</div></div></div></div>`;

test('notes, which Excel puts behind the table', () => {
  const { comments, grid } = sheetOf(NOTED);
  expect([...grid.cells()].map(([row, column, { value }]) => [row, column, value])).toEqual([[0, 0, 'a'], [0, 1, 5]]);
  expect(comments!.map(({ cell, author, text }) => [cell, author, plainText(text)])).toEqual([
    ['A1', 'Ann & Co', 'Ann:\nsee below'],
    ['B2', undefined, 'second'],
  ]);
  const [first] = comments![0]!.text.blocks;
  expect(first).toMatchObject({ content: [{ text: 'Ann:', props: { bold: true } }] });
});

test('notes come back from what is written', () => {
  const text = (words: string) => ({ blocks: words.split('\n').map((line) => paragraph([{ text: line, props: {} }])) });
  const comments = [
    { id: 'note1', cell: 'A1', author: '<Ann>', text: text('one\ntwo') },
    { id: 'note2', cell: 'C1', text: text('-->') },
    { id: 'note3', cell: 'E4', text: text('beside nothing') },
  ];
  const written = writeHtml(createWorkbook({ sheets: [{ name: 'S', rows: [['x', null, 3]], comments }] }));
  expect(sheetOf(written).comments).toEqual(comments);
  expect(valuesOf(written).filter(([, , value]) => value !== undefined)).toEqual([[0, 0, 'x'], [0, 2, 3]]);
  expect(written).toMatch(/Note"><x:Row>0<\/x:Row><x:Column>2</);
});

test('a page has the title and the author of its workbook', () => {
  const properties = { title: 'Sales & <more>', author: 'Ann "A"', keywords: 'a, b' };
  expect(readHtml(writeHtml(createWorkbook({ properties }))).properties).toEqual(properties);
});

test('cells that look as usual have no format of their own', () => {
  const rows = [[1, 'a', true, null, { value: 'big', format: { font: { size: 18, bold: true } } }], [{ value: 2, format: { align: { horizontal: 'left' } } }]] as const;
  const { grid } = sheetOf(writeHtml(createWorkbook({ sheets: [{ name: 'S', rows }] })));
  expect([...grid.cells()].map(([row, column, cell]) => [row, column, cell])).toEqual([
    [0, 0, { value: 1 }], [0, 1, { value: 'a' }], [0, 2, { value: true }], [0, 4, { value: 'big', format: { font: { size: 18, bold: true } } }],
    [1, 0, { value: 2, format: { align: { horizontal: 'left' } } }],
  ]);
});

test('black text in a colored cell stays black', () => {
  expect(sheetOf('<table><tr><td style="color:red">a <span style="color:black">b</span></table>').grid.cell(0, 0)).toMatchObject({
    value: { blocks: [{ content: [{ text: 'a ' }, { text: 'b', props: { color: { rgb: '000000' } } }] }] }, format: { font: { color: { rgb: 'FF0000' } } },
  });
});

test('a sheet that begins further down keeps its places, so that its formulas stay right', () => {
  const written = writeHtml(createWorkbook({ sheets: [{ name: 'S', cells: { C3: 1, C4: { formula: 'C3+1', value: 2 } } }] }));
  expect([...sheetOf(written).grid.cells()].map(([row, column, cell]) => [row, column, cell])).toEqual([[2, 2, { value: 1 }], [3, 2, { value: 2, formula: 'C3+1' }]]);
  const far = writeHtml(createWorkbook({ sheets: [{ name: 'S', cells: { A500000: 1 } }] }));
  expect(far.match(/<tr/g)).toHaveLength(2);
  expect(far).toContain('mso-xlrowspan:499999');
  expect(valuesOf(far)).toEqual([[499_999, 0, 1]]);
});

test('the far corner of a sparse sheet stays at its address and costs only a few HTML elements', () => {
  const warnings: string[] = [];
  const cells = { A1: 'start', XFD1048576: { value: 6, formula: 'LEN(A1)+1' } };
  const written = writeHtml(createWorkbook({ sheets: [{ name: 'S', cells }] }), { onWarning: ({ message }) => warnings.push(message) });
  expect(warnings).toEqual([]);
  expect(written.length).toBeLessThan(4_096);
  const sheet = sheetOf(written);
  expect(sheet.grid.cell(0, 0)?.value).toBe('start');
  expect(sheet.grid.cell(1_048_575, 16_383)).toMatchObject(cells.XFD1048576);
  expect(sheet.merges).toBeUndefined();
});

test('empty row runs respect hidden rows, row heights and the last merge of a sheet', () => {
  const grid = gridOf({
    cells: [[0, 0, { value: 1 }], [5, 0, { value: 2 }], [1_048_571, 2, { value: 'last' }]],
    rows: [[3, 4, { hidden: true }], [7, 5, { height: 22 }]],
  });
  const book = createWorkbook({ sheets: [{ name: 'S', grid, merges: ['C1048572:J1048576'] }] });
  const [reopened] = readHtml(writeHtml(book)).sheets;
  expect(reopened!.grid.row(3)?.height).toBe(22);
  expect(reopened!.grid.row(7)?.height).toBe(22);
  expect(reopened!.grid.cell(5, 0)).toBeUndefined();
  expect(reopened!.grid.cell(1_048_567, 2)?.value).toBe('last');
  expect(reopened!.merges).toEqual(['C1048568:J1048572']);
});

test('only excess blank rows are shortened when several tables would overflow one sheet', () => {
  const book = createWorkbook({ sheets: [
    { name: 'First', cells: { A1: 1, A1048576: 2 } },
    { name: 'Second', cells: { A1: 3 } },
  ] });
  const warnings: string[] = [];
  const page = readHtml(writeHtml(book), { onWarning: ({ message }) => warnings.push(message) });
  expect(warnings).toEqual(['Omitted 3 blank rows to fit the tables on one sheet']);
  expect([...page.sheets[0]!.grid.cells()].map(([row, , cell]) => [row, cell.value])).toEqual([
    [0, 'First'], [1, 1], [1_048_573, 2], [1_048_574, 'Second'], [1_048_575, 3],
  ]);
});

test('words that look as usual are not set apart from their cell', () => {
  const cell = (inside: string) => sheetOf(`<table><tr><td>${inside}</table>`).grid.cell(0, 0);
  expect(cell('a <span style="color:#000000">b</span> <font face="Calibri">c</font>')).toEqual({ value: 'a b c' });
  expect(cell('a <b>b</b>')).toMatchObject({ value: { blocks: [{ content: [{ text: 'a ' }, { text: 'b', props: { bold: true } }] }] } });
});

test('a number format may end with the space that is as wide as another sign', () => {
  const number = '_(@_ ', written = writeHtml(createWorkbook({ sheets: [{ name: 'S', rows: [[{ value: 'a', format: { number } }]] }] }));
  expect(sheetOf(written).grid.cell(0, 0)?.format).toEqual({ number });
});

test('what a format puts around a text, or hides, is not taken for the text', () => {
  const rows = [['"sales "@', ';;;', '_(@_)'].map((number) => ({ value: 'Tea', format: { number } }))];
  const written = writeHtml(createWorkbook({ sheets: [{ name: 'S', rows }] }));
  expect(written).toContain('>sales Tea<');
  expect([...sheetOf(written).grid.cells()].map(([, , cell]) => cell)).toEqual(rows[0]);
});

test('a cell with nothing in it can have a link', () => {
  const links = [{ range: 'B1', link: { url: 'https://example.com/' } }];
  expect(sheetOf(writeHtml(createWorkbook({ sheets: [{ name: 'S', rows: [['a', null, 'b']], links }] }))).links).toEqual(links);
});

test('widths beyond the last cell survive in a colgroup without extra cells or a wider clipboard', () => {
  const columns: GridData['columns'] = [[1, 1, { width: 13 }], [16_383, 1, { width: 24 }]];
  const doc = (empty: boolean) => createWorkbook({ sheets: [{
    name: 'S', grid: gridOf({ columns, cells: empty ? [] : [[0, 0, { value: 'only one' }]] }),
  }] });
  for (const empty of [true, false]) {
    const page = writeHtml(doc(empty)), copy = readHtml(page);
    expect(page.match(/<td\b/g)).toHaveLength(1);
    expect(page.length).toBeLessThan(2048);
    expect(copy.sheets[0]!.grid.column(16_383)?.width).toBe(24);
    expect(sheetOf(writeHtml(copy)).grid.column(1)?.width).toBe(13);
  }
  for (const options of [{ range: 'A1' }, { isClip: true }])
    expect(sheetOf(writeHtml(doc(false), options)).grid.column(1)).toBeUndefined();
});

test('a cell far to the right does not push the rows below it out of the page', () => {
  const warnings: string[] = [], cells = { A1: 'a', XFD1: 'far', A200: 'b', B200: 'c' };
  const written = writeHtml(createWorkbook({ sheets: [{ name: 'S', cells }] }), { onWarning: ({ message }) => warnings.push(message) });
  expect(written.length).toBeLessThan(4_096);
  expect(valuesOf(written)).toEqual([[0, 0, 'a'], [0, 16_383, 'far'], [199, 0, 'b'], [199, 1, 'c']]);
  expect(warnings).toEqual([]);
});

test('a text of several looks keeps its spaces, and stays a text if it looks like a number', () => {
  const mixed = (first: string, second: string) =>
      richText([paragraph([{ text: first, props: { bold: true } }, { text: second, props: {} }])]),
    texts = [mixed(' two', '  words '), mixed('two  ', 'words'), mixed('1', '/2')];
  const written = writeHtml(createWorkbook({ sheets: [{ name: 'S', rows: [texts.map((value) => ({ value }))] }] }));
  expect([...sheetOf(written).grid.cells()].map(([, , { value }]) => value)).toEqual(texts);
});

test('cells that hold only space are not empty, and spaces before the end of a line stay', () => {
  const cells = [' ', '\xa0', '\n', 'a\n', 'a \r\nb'].map((value) => ({ value }));
  expect([...sheetOf(writeHtml(createWorkbook({ sheets: [{ name: 'S', rows: [cells] }] }))).grid.cells()].map(([, , { value }]) => value))
    .toEqual([' ', '\xa0', '\n', 'a\n', 'a \nb']);
});

test('a carriage return can split a rich run or be the first half of a break across runs or paragraphs', async () => {
  const rich = richText([
    paragraph([{ text: 'A\rB\r', props: { bold: true } }, { text: '\nC\r', props: {} }]),
    paragraph('D'),
  ]);
  const book = createWorkbook({ sheets: [{ name: 'S', cells: { A1: { value: rich } } }] });
  const cell = (await html.read!(await html.write!(book))).sheets[0]!.grid.cell(0, 0)!;
  expect(cell.value && typeof cell.value === 'object' && 'blocks' in cell.value && plainText(cell.value)).toBe('A\nB\nC\nD');
});

test('the UTF-8 file keeps the spaces either side of a removed control and quotes a lone surrogate', async () => {
  const book = createWorkbook({ sheets: [{ name: 'S', rows: [['EC \u0016 H', '\ud8018', '😀']] }] });
  const bytes = await html.write!(book);
  expect(new TextDecoder().decode(bytes)).toContain('\\ud8018');
  expect([...(await html.read!(bytes)).sheets[0]!.grid.cells()].map(([, , cell]) => cell.value)).toEqual(['EC  H', '\ud8018', '😀']);
});

test('texts that look like numbers or days stay texts', () => {
  const texts = ['1/2', 'August 9', 'Friday, 29 May 2015', '50 %', '€ 5', 'true', 'May'];
  expect(valuesOf(writeHtml(createWorkbook({ sheets: [{ name: 'S', rows: [texts] }] })))).toEqual(texts.map((text, i) => [0, i, text]));
});

test('what is inside a cell with two lines under its text has two as well', () => {
  const cell = { value: 'two  spaces', format: { font: { underline: 'double' as const } } };
  expect([...sheetOf(writeHtml(createWorkbook({ sheets: [{ name: 'S', rows: [[cell]] }] }))).grid.cells()]).toEqual([[0, 0, cell]]);
});

describe('pasting', () => {
  const pasted = (html: string): Sheet => readHtml(html, { isPasted: true }).sheets[0]!;
  const PIXEL = 'data:image/gif;base64,R0lGODlhBAACAIAAAP8AAAAA/ywAAAAABAACAAACAwRuBQA7';

  test('the colors that a page has for all of its text stay there', () => {
    const page = '<div style="background:#1e1e1e;color:#e0e0e0"><p>some words of a dark page</p></div>';
    expect(pasted(page).grid.cell(0, 0)?.format?.fill).toBeUndefined();
    expect(pasted(page).grid.cell(0, 0)?.format?.font?.color).toBeUndefined();
    expect(sheetOf(page).grid.cell(0, 0)?.format?.fill).toBeDefined();
  });

  test('columns are as wide as what is in them, up to where it has several lines', () => {
    const { grid } = pasted(`<table><tr><td>a<td>${'some words '.repeat(4)}<td>${'very many words '.repeat(20)}</table>`), widths = [0, 1, 2].map((at) => grid.column(at)?.width ?? 0);
    expect(widths[1]).toBeGreaterThan(35);
    expect(widths[2]).toBe(45);
    expect(grid.cell(0, 2)?.format?.align?.wrap).toBe(true);
    expect(grid.column(1)?.custom).toBeUndefined();
  });

  test('a row has room for its pictures, one beside the other', () => {
    const { drawings, grid } = pasted(`<table><tr><td><img src="${PIXEL}" width="80" height="40"><img src="${PIXEL}" width="20" height="60"><br>name</table>`), [one, two] = drawings!;
    expect(grid.row(0)?.height).toBeGreaterThanOrEqual(45 + 15);
    expect([one, two].map((each) => ('from' in each!.anchor ? each!.anchor.from.dx : undefined))).toEqual([expect.any(Number), expect.any(Number)]);
    expect('from' in two!.anchor && 'from' in one!.anchor && two!.anchor.from.dx - one!.anchor.from.dx).toBeGreaterThanOrEqual(60);
  });

  test('lists are indented by their levels', () => {
    const { grid } = pasted('<ul><li>a<ul><li>b</ul><li>c</ul>');
    expect([0, 1, 2].map((row) => grid.cell(row, 0)?.format?.align?.indent ?? 0)).toEqual([0, 1, 0]);
  });
});

describe('for the clipboard', () => {
  const written = writeHtml(createWorkbook({ sheets: [{ name: 'S', rows: [[{ value: 1234.5, format: { number: '#,##0.00' } }, { value: 46017, format: { number: 'yyyy-mm-dd' } }, true, '007', 'word']] }] }), { isClip: true });
  const tags = [...written.matchAll(/<td[^>]*>/g)].map(([tag]) => tag.replaceAll('&quot;', '"'));

  test('what cells hold is said in the ways of Google Sheets and Calc', () => {
    expect(tags[0]).toContain('data-sheets-value="{"1":3,"3":1234.5}" data-sheets-numberformat="{"1":2,"2":"#,##0.00","3":1}" sdval="1234.5" sdnum="1033;0;#,##0.00"');
    expect(tags[1]).toContain('{"1":5,"2":"yyyy-mm-dd","3":1}');
    expect(tags[2]).toContain('{"1":4,"4":1}');
    expect(tags[3]).toContain('{"1":2,"2":"007"}');
    expect(tags[4]).not.toContain('data-sheets');
    expect(written).toContain('<google-sheets-html-origin><table data-sheets-root="1">');
  });

  test('a format is its code, since Calc takes the names that Excel has for some for codes', () => {
    expect(written).toContain('mso-number-format:"\\#\\,\\#\\#0\\.00"');
  });

  test('and it comes back as it was', () => {
    expect([...sheetOf(written).grid.cells()].map(([, , { value, format }]) => [value, format?.number])).toEqual([[1234.5, '#,##0.00'], [46017, 'yyyy-mm-dd'], [true, undefined], ['007', undefined], ['word', undefined]]);
  });
});

test('the name of a sheet that looks like a day stays a text', () => {
  const written = writeHtml(createWorkbook({ sheets: ['Dec01', 'Jan02'].map((name) => ({ name, rows: [['a']] })) }));
  expect(valuesOf(written).map(([, , value]) => value)).toEqual(['Dec01', 'a', 'Jan02', 'a']);
});

test('the headings of several sheets keep significant spaces, even in a name of only spaces', () => {
  const make = (names: string[]) => createWorkbook({ sheets: names.map((name) => ({ name, rows: [['x']] })) });
  const book = make([' Local', 'Q1 ', ' ']), page = readHtml(writeHtml(book));
  expect(lostValue(book, page, 'html')).toBeUndefined();
  expect(lostValue(make(['Local', 'Q1 ', ' ']), page, 'html')).toContain('"Local" → " Local"');
});
