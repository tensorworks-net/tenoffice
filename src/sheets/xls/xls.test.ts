// Whole workbooks, written as Excel 97 files and read again: one test for each thing that was once wrong or is easily so.
import { expect, test } from 'vitest';
import type { Chart } from '../../core/chart/model.ts';
import { readCfb, readStream, writeCfb } from '../../core/package/cfb.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { encodePng } from '../../core/image/png.ts';
import { isRichText, paragraph, richText, run } from '../../core/text/text.ts';
import { DocumentError } from '../../core/error.ts';
import { createWorkbook } from '../create.ts';
import { GridBuilder } from '../grid.ts';
import type { ConditionalFormat, Sheet, Workbook } from '../model.ts';
import { xls } from './index.ts';
import { keptRecords } from './kept.ts';
import { shortNames } from './write/workbook.ts';
import { RECORD, Records } from '../../core/ole/biff/records.ts';

const again = async (workbook: Workbook): Promise<Workbook> =>
  xls.read!(await xls.write!(workbook), { onWarning: ({ message }) => { throw new Error(message); } });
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

test('values of every kind', async () => {
  const values = [1, 80.5, 1 / 3, -7, 1e300, 'text', 'žluťoučký', '', true, false, { error: '#N/A' }] as const;
  const { grid } = await sheetAgain((grid) => values.forEach((value, i) => grid.cell(i, 0, { value })));
  expect(values.map((_, i) => grid.cell(i, 0)?.value)).toEqual(values.map((value) => value));
});

test('texts longer than a record, in both widths', async () => {
  const texts = ['a'.repeat(20_000), 'ř'.repeat(9_000), 'b'];
  const { grid } = await sheetAgain((grid) => texts.forEach((value, i) => grid.cell(i, 0, { value })));
  expect(texts.map((_, i) => grid.cell(i, 0)?.value)).toEqual(texts);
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

test('names that have become cells since, and names that nobody defined', async () => {
  const {
    names,
  } = await again(book(() => {}, {}, { names: [{ name: 'TAX2024', formula: 'One!$A$1' }, { name: 'nothing', formula: '' }] }));
  expect(names).toMatchObject([{ name: '_TAX2024', formula: 'One!$A$1' }, { name: 'nothing', formula: '#NAME?' }]);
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
      { range: 'A5', link: { url: 'https://example.org/', tooltip: 'there' } }, { range: 'A6', link: { anchor: 'Two!A1' } },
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

test('in a sheet that hides its rows, those that the file has show', async () => {
  const { sheets: [sheet] } = await again(book((grid) => grid.rows(1, 2, {}), { defaults: { rowHeight: 15, zeroHeight: true } }));
  expect([...sheet!.grid.rows()]).toEqual([[1, 2, {}]]);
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
  const { sheets: [sheet], media } = await again(book(() => {}, { page, background: 'dot' }, { media: { dot: PIXEL } }));
  const { LH } = sheet!.page!.headerFooter!.pictures!;
  expect(LH).toMatchObject({ width: 30, height: 15 });
  expect(media[LH!.media]).toEqual(PIXEL);
  expect(media[sheet!.background!]!.type).toBe('image/bmp');
});

const CHART: Chart = {
  plots: [{ id: 'a', type: 'bar', grouping: 'stacked', overlap: 100, gapWidth: 80, axes: ['1', '2'] }],
  series: [
    {
      plot: 'a', index: 0, name: { formula: 'One!$B$1', values: ['First'] },
      categories: { formula: 'One!$A$2:$A$4', values: ['x', 'y', 'z'] }, values: { formula: 'One!$B$2:$B$4', values: [1, 2, 3] },
      fill: { type: 'solid', color: { rgb: 'FF8800' } },
    },
    {
      plot: 'a', index: 1, name: { values: ['Second'] }, values: { formula: 'One!$C$2:$C$4', values: [4, 5, 6] },
      trendlines: [{ type: 'linear' }],
    },
  ],
  axes: [
    { id: '1', type: 'category', crosses: '2', position: 'bottom' },
    { id: '2', type: 'value', crosses: '1', position: 'left', min: 0, max: 20, majorGridlines: {} },
  ],
  title: { text: richText('Both') }, legend: { position: 'right' },
};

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
        name: { formula: 'One!$B$1', values: ['First'] }, categories: { values: ['x', 'y', 'z'] },
        values: { formula: 'One!$B$2:$B$4', values: [1, 2, 3] }, fill: { type: 'solid', color: { rgb: 'FF8800' } },
      },
      { name: { values: ['Second'] }, values: { values: [4, 5, 6] }, trendlines: [{ type: 'linear' }] },
    ]);
    expect(chart.axes).toMatchObject([{ type: 'category' }, { type: 'value', min: 0, max: 20 }]);
    expect(chart.legend?.position).toBe('right');
  }
  expect(sheets[1]!.type).toBe('chartsheet');
});

test('what the model has no place for goes back where it was, with formats by their new numbers', async () => {
  const format = (out: number[]): Uint8Array => new Uint8Array(out);
  // Format 200 is '0.000'; the data field of the pivot table has it
  const pivots = format([
    0x1e, 0x04, 10, 0, 200, 0, 5, 0, 0, ...[...'0.000'].map((c) => c.charCodeAt(0)), 0xc5, 0, 14, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    200, 0, 0xff, 0xff,
  ]);
  const kept = {
    format: 'xls',
    parts: {
      'sheet 1/pivots': keptRecords(pivots),
      '_VBA_PROJECT_CUR/VBA/dir': { type: 'application/vnd.ms-office.vbaProject', data: format([1, 2, 3]) },
    },
  };
  const file = await xls.write!(book((grid) => grid.cell(0, 0, { value: 1, format: { number: '0.0' } }), {}, { kept }));
  expect(recordsOf(file)).toContain(RECORD.SXDI);
  const { kept: found } = await xls.read!(file);
  expect(found?.parts['_VBA_PROJECT_CUR/VBA/dir']?.data).toEqual(format([1, 2, 3]));
  expect(new TextDecoder('latin1').decode(found!.parts['sheet 1/pivots']!.data)).toContain('0.000');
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

test('names of sheets that are too long become short, and stay different', () => {
  const long = 'A name of more characters than fit';
  expect(shortNames(['One', long, `${long} too`])).toEqual([
    'One', 'A name of more characters than ', 'A name of more characters tha~2',
  ]);
});
