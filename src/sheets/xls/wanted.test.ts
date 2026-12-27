// What Excel 2021 wants of an .xls where the specification says otherwise or nothing: asked of it with one small workbook for each
// feature (tools/office/features.ts), and taken from what it writes itself. What it does not open is a rule of test/strict as well.
import { expect, test } from 'vitest';
import type { Drawing } from '../../core/drawing/model.ts';
import { RECORD } from '../../core/ole/biff/records.ts';
import { C } from '../../core/ole/chart/records.ts';
import { readCfb, writeCfb, type CfbStream } from '../../core/package/cfb.ts';
import { calculate } from '../formula/index.ts';
import { createWorkbook, type NewSheet, type NewWorkbook } from '../index.ts';
import type { AutoFilter, ConditionalRule, FilterColumn, Sheet, Workbook } from '../model.ts';
import { xls } from './index.ts';

const ROWS = [['Name', 'Count', 'Price'], ['a', 1, 2.5], ['b', 3, 4]];
const book = (sheet: Omit<NewSheet, 'name'>, more: Omit<NewWorkbook, 'sheets'> = {}): Workbook =>
  createWorkbook({ ...more, sheets: [{ name: 'My sheet', rows: ROWS, ...sheet }] });
// What is in the records of a kind, in hexadecimal.
async function recordsOf(workbook: Workbook, type: number): Promise<string[]> {
  const data = Buffer.from((readCfb(await xls.write!(workbook)).entries.get('Workbook') as CfbStream).read()), found: string[] = [];
  for (let at = 0; at + 4 <= data.length; at += 4 + data.readUInt16LE(at + 2)) {
    if (data.readUInt16LE(at) === type) found.push(data.toString('hex', at + 4, at + 4 + data.readUInt16LE(at + 2)));
  }
  return found;
}
const again = async (workbook: Workbook): Promise<Sheet> => (await xls.read!(await xls.write!(workbook))).sheets[0]!;
const withRule = (rule: object): Workbook => book({ conditions: [{ ranges: 'B2:B3', rule: rule as ConditionalRule }] });

test('chart sheets default to landscape and keep an explicit portrait setting', async () => {
  const workbook = createWorkbook({ sheets: [
    { name: 'Data', rows: ROWS },
    { name: 'Default', type: 'chartsheet' },
    { name: 'Portrait', type: 'chartsheet', page: { landscape: false } },
    { name: 'Landscape', type: 'chartsheet', page: { landscape: true } },
  ] });
  const { sheets } = await xls.read!(await xls.write!(workbook));
  expect(sheets.map(({ page }) => page?.landscape)).toEqual([undefined, true, false, true]);
  expect((await recordsOf(workbook, RECORD.Setup)).map((setup) => setup.slice(20, 24))).toEqual(['0200', '0000', '0200', '0000']);
});

const BAR = { type: 'bar', color: { rgb: '4472C4' }, min: { type: 'min' }, max: { type: 'max' } };
test('the bit of a bar for its value says that it is hidden', async () => {
  const flagsOf = async (rule: object): Promise<string> => /(0[0-9])0a5a/.exec((await recordsOf(withRule(rule), RECORD.CF12))[0]!)![1]!;
  expect(await flagsOf(BAR)).toBe('00');
  expect(await flagsOf({ ...BAR, showValue: false })).toBe('02');
  expect((await again(withRule({ ...BAR, showValue: false }))).conditions![0]!.rule).toMatchObject({ showValue: false });
  expect((await again(withRule(BAR))).conditions![0]!.rule).not.toHaveProperty('showValue');
});

test('the formula of a threshold says where a cell is, not how far away', async () => {
  const bar = { ...BAR, min: { type: 'formula', value: '$C$2' }, max: { type: 'percent', value: '100' } };
  expect((await recordsOf(withRule(bar), RECORD.CF12))[0]).toMatch(/07050044(01000200)/);
  expect((await again(withRule(bar))).conditions![0]!.rule).toMatchObject({ min: { type: 'formula', value: '$C$2' } });
});

test('a rule about dates says twice which', async () => {
  for (const [period, numbers] of Object.entries({ today: '0f0000', last7Days: '120002', nextMonth: '140008', thisMonth: '180009' })) {
    const [more] = await recordsOf(withRule({ type: 'date', period }), RECORD.CFEx);
    expect(more!.slice(-34), period).toBe(`10${numbers.slice(4)}`.padEnd(34, '0'));
    expect(more, period).toContain(`00${numbers.slice(0, 2)}`);
    expect((await again(withRule({ type: 'date', period }))).conditions![0]!.rule).toMatchObject({ type: 'date', period });
  }
});

test('icons that came later are written as others of as many', async () => {
  const icons = { type: 'icons', set: '5Boxes', thresholds: [0, 20, 40, 60, 80].map((value) => ({ type: 'percent', value: String(value) })) };
  expect((await again(withRule(icons))).conditions![0]!.rule).toMatchObject({ ...icons, set: '5Quarters' });
});

const filtered = (column: FilterColumn): Workbook => book({ filter: { range: 'A1:C3', columns: { 1: column } } });
test('a filter of a later kind has an empty record of the old one in front, and what it comes to in its own', async () => {
  const month: FilterColumn = { type: 'dynamic', kind: 'lastMonth', value: 46327, max: 46357 };
  expect(await recordsOf(filtered(month), RECORD.AutoFilter)).toEqual(['01000000'.padEnd(48, '0')]);
  expect(await recordsOf(filtered(month), RECORD.ContinueFrt12)).toHaveLength(2);
  const color: FilterColumn = { type: 'color', format: { fill: { type: 'pattern', pattern: 'solid', color: { rgb: 'FFEB84' }, background: { rgb: 'FFEB84' } } } };
  const icon: FilterColumn = { type: 'icon', set: '3Arrows', icon: 2 }, dates: FilterColumn = { type: 'values', values: [], dates: [{ group: 'month', year: 2026, month: 3 }] };
  for (const column of [month, color, icon, dates]) {
    expect(await recordsOf(filtered(column), RECORD.AutoFilter)).toHaveLength(1);
    expect((await again(filtered(column))).filter!.columns![1]).toMatchObject(column.type === 'color' ? { type: 'color' } : column);
  }
});

test('a text in a list of many values says first how long it is, and then nothing, in place of nothing first', async () => {
  const many: FilterColumn = { type: 'values', values: ['Pear', '*?~', 'Žluť', '12.5'], blanks: true }, workbook = filtered(many);
  const parts = (await recordsOf(workbook, RECORD.ContinueFrt12)).map((part) => part.slice(24));
  expect(parts).toEqual([
    '0602040100000000000000' + '50656172', '0602030100000000000000' + '2a3f7e', '06020401000000000000' + '017d016c0075006501', '0602040100000000000000' + '31322e35', '0c02'.padEnd(20, '0'),
  ]);
  expect((await again(workbook)).filter!.columns).toEqual({ 1: many });
});

test('a filter of a later kind in a table has an empty old one in its field, and comes right behind the first part of the table', async () => {
  const columns: Record<number, FilterColumn> = { 1: { type: 'dynamic', kind: 'aboveAverage', value: 2 } };
  const { sheets: [sheet], ...rest } = book({ rows: [{ table: 'T', columns: ['Name', 'Count'], rows: [['a', 1], ['b', 3]] }] });
  const table = { ...sheet!.tables![0]!, filter: { range: 'A1:B3', columns } }, workbook = { ...rest, sheets: [{ ...sheet!, tables: [table] }] };
  expect((await recordsOf(workbook, RECORD.Feature11))[0]).toContain('18000000' + '0000' + '0100'.padEnd(48, '0'));
  const data = Buffer.from((readCfb(await xls.write!(workbook)).entries.get('Workbook') as CfbStream).read()), order: string[] = [];
  for (let at = 0; at + 4 <= data.length; at += 4 + data.readUInt16LE(at + 2)) {
    const type = data.readUInt16LE(at);
    if (type === RECORD.List12) order.push(`part ${data.readUInt16LE(at + 16)}`);
    else if (type === RECORD.AutoFilter12) order.push('filter');
  }
  expect(order.slice(0, 3)).toEqual(['part 0', 'filter', 'part 1']);
  expect((await again(workbook)).tables![0]!.filter).toEqual(table.filter);
});

test('a button of a filter that is hidden is there, and hidden', async () => {
  const workbook = filtered({ type: 'none', hiddenButton: true });
  expect(await recordsOf(workbook, RECORD.Obj)).toHaveLength(3);
  expect((await recordsOf(workbook, RECORD.MsoDrawing)).map((art) => /bf03(\w{8})/.exec(art)![1])).toEqual(['00000100', '02000300', '00000100']);
  expect(await recordsOf(workbook, RECORD.AutoFilter)).toEqual([]);
  expect(await recordsOf(workbook, RECORD.AutoFilter12)).toEqual([]);
  expect((await again(workbook)).filter!.columns).toEqual({ 1: { type: 'none', hiddenButton: true } });
});

test('a manually hidden row and filter buttons alone leave the sheet unfiltered', async () => {
  const hidden = (column: FilterColumn): Workbook => {
    const workbook = filtered(column), sheet = workbook.sheets[0]!;
    return { ...workbook, sheets: [{ ...sheet, grid: sheet.grid.edited({ rows: { hidden: true }, at: 2, count: 1 }) }] };
  };
  for (const hiddenButton of [false, true]) {
    const workbook = hidden({ type: 'none', hiddenButton });
    expect(await recordsOf(workbook, RECORD.FilterMode)).toEqual([]);
    expect((await again(workbook)).grid.row(2)?.hidden).toBe(true);
  }
  expect(await recordsOf(hidden({ type: 'values', values: ['1'], hiddenButton: true }), RECORD.FilterMode)).toEqual(['']);
});

test('a table can hide a filter button without putting a filter on its field', async () => {
  const workbook = book({ rows: [{ table: 'Sales', columns: ['Name', 'Count'], rows: [['a', 1], ['b', 3]] }] });
  const sheet = workbook.sheets[0]!, filter: AutoFilter = { range: 'A1:B3', columns: { 1: { type: 'none', hiddenButton: true } } };
  const made = { ...workbook, sheets: [{ ...sheet, tables: [{ ...sheet.tables![0]!, filter }] }] };
  expect(await recordsOf(made, RECORD.AutoFilter12)).toEqual([]);
  expect((await again(made)).tables![0]!.filter).toEqual(filter);
});

test('what a filter or a table sorts has the headings with it', async () => {
  const sort = { range: 'A2:C3', keys: [{ range: 'B2:B3' }] };
  const inFilter = book({ filter: { range: 'A1:C3', sort } });
  expect((await recordsOf(inFilter, RECORD.SortData))[0]!.slice(28, 60)).toBe('00000000020000000000000002000000');
  expect((await again(inFilter)).filter!.sort).toEqual(sort);
  const inTable = createWorkbook({ sheets: [{ name: 'S', cells: { A1: { table: 'T', columns: ['Name', 'Count', 'Price'], rows: ROWS.slice(1) } } }] });
  const [sheet] = inTable.sheets, table = { ...sheet!.tables![0]!, sort };
  const sorted = { ...inTable, sheets: [{ ...sheet!, tables: [table] }] };
  expect((await recordsOf(sorted, RECORD.SortData))[0]!.slice(28, 44)).toBe('0000000002000000');
  expect((await again(sorted)).tables![0]!.sort).toEqual(sort);
});

test('a row of totals has formulas with relative ranges, or Excel takes the table to end above it', async () => {
  const workbook = await calculate(createWorkbook({
    sheets: [{ name: 'S', cells: { A1: { table: 'T', columns: [{ name: 'Name' }, { name: 'Count', total: 'sum' }], rows: [['a', 1], ['b', 3]] }, E1: { formula: 'SUM(T[Count])' }, E2: { formula: 'SUBTOTAL(101,$B$2:$B$3)' } } }],
  }));
  const formulas = (await recordsOf(workbook, RECORD.Formula)).map((data) => data.slice(44));
  expect(formulas.some((tokens) => tokens.includes('250100020001c001c0'))).toBe(true);
  expect(formulas.some((tokens) => tokens.includes('25010002000100' + '0100'))).toBe(true);   // those elsewhere are fixed
  const { grid, tables } = await again(workbook);
  expect(tables?.[0]?.totals).toBe(true);
  expect(grid.cell(3, 1)?.formula).toBe('SUBTOTAL(109,B2:B3)');
  expect(grid.cell(0, 4)?.formula).toBe('SUM($B$2:$B$3)');
  expect(grid.cell(1, 4)?.formula).toBe('SUBTOTAL(101,$B$2:$B$3)');
});

test('a column that says no width has that of the sheet, or the one that Excel gives', async () => {
  const widthOf = async (defaults?: NonNullable<Sheet['defaults']>): Promise<string> =>
    (await recordsOf(book({ columns: [null, { hidden: true }], ...(defaults && { defaults }) }), RECORD.ColInfo))[0]!.slice(8, 12);
  expect(await widthOf()).toBe('2409');
  expect(await widthOf({ columnWidth: 20 })).toBe('0014');
});

test('a legend that stands freely has the bit that is to be ignored', async () => {
  const workbook = book({ charts: [{ kind: 'column', data: 'A1:B3', at: 'E1:L16' }] }), [sheet] = workbook.sheets, [placed] = sheet!.drawings!;
  const flagsOf = async (layout?: { readonly x: number; readonly y: number }): Promise<string> => {
    const drawing = placed!.drawing as Extract<Drawing, { type: 'chart' }>, legend = { position: 'right', ...(layout && { layout: { ...layout, xEdge: true, yEdge: true } }) } as const;
    const drawings = [{ ...placed!, drawing: { ...drawing, chart: { ...drawing.chart, legend } } }];
    return (await recordsOf({ ...workbook, sheets: [{ ...sheet!, drawings }] }, C.Legend))[0]!.slice(32);
  };
  expect(await flagsOf()).toBe('03011f00');
  expect(await flagsOf({ x: 0.6, y: 0.3 })).toBe('07011200');
});

test('what labels show is said for old programs as one thing, and beside that in full', async () => {
  const chartOf = (kind: 'pie' | 'column' | 'area', labels: object): Workbook => {
    const workbook = book({ charts: [{ kind, data: 'A1:B3', at: 'E1:L16' }] }), [sheet] = workbook.sheets, [placed] = sheet!.drawings!;
    const drawing = placed!.drawing as Extract<Drawing, { type: 'chart' }>, series = drawing.chart.series.map((one) => ({ ...one, labels }));
    return { ...workbook, sheets: [{ ...sheet!, drawings: [{ ...placed!, drawing: { ...drawing, chart: { ...drawing.chart, series } } }] }] };
  };
  const value = { showValue: true }, category = { showCategory: true }, percent = { showPercent: true }, name = { showSeries: true };
  // As Excel writes it: the flags of the text (with 0x10 for one that is automatic), what is shown in full, and the look of the series
  const table: readonly (readonly ['pie' | 'column' | 'area', object, string, string | undefined, string | undefined])[] = [
    ['pie', { ...category, ...percent }, '1058', undefined, '1600'], ['pie', { ...value, ...percent }, '1010', '0c00', '0300'], ['pie', { ...value, ...category, ...percent, ...name }, '1010', '0f00', '5700'],
    ['column', value, '1400', undefined, '0100'], ['column', percent, '1400', undefined, '0100'], ['column', { ...value, ...category }, '1400', '0600', '1100'], ['column', { ...category, ...name }, '1040', '0300', '5000'],
    ['area', name, '1040', undefined, '1000'], ['area', category, '1000', '0200', undefined], ['area', { ...category, ...name }, '1040', '0300', '1000'],
  ];
  for (const [kind, labels, flags, contents, attached] of table) {
    const workbook = chartOf(kind, labels), what = `${kind} ${Object.keys(labels).join()}`;
    expect((await recordsOf(workbook, C.Text)).map((text) => text.slice(48, 52)), what).toContain(flags);
    expect((await recordsOf(workbook, C.DataLabExtContents))[0]?.slice(24, 28), what).toBe(contents);
    expect((await recordsOf(workbook, C.AttachedLabel))[0], what).toBe(attached);
    const { drawing } = (await again(workbook)).drawings![0]!, wanted = kind === 'pie' || !('showPercent' in labels) ? labels : value;
    expect((drawing as Extract<Drawing, { type: 'chart' }>).chart.series[0]!.labels, what).toMatchObject({ showValue: false, showCategory: false, showPercent: false, showSeries: false, ...wanted });
  }
});

test('rows that nobody has set say how high they are by the font of the sheet, for LibreOffice goes by that', async () => {
  const heights = async (more: Omit<NewSheet, 'name'> = {}): Promise<unknown> => [...new Set((await recordsOf(book(more), RECORD.Row)).map((row) => (parseInt(row.slice(14, 16) + row.slice(12, 14), 16) & 0x7fff) / 20))];
  expect(await heights()).toEqual([15]);
  expect(await heights({ defaults: { rowHeight: 20 } })).toEqual([20]);
  expect((await again(book({}))).grid.row(0)?.height).toBeUndefined();
});

// ---- as Excel writes it, where we would not ----

// The first sheet of a file in which the records of a kind have other bytes, in hexadecimal.
async function readAs(workbook: Workbook, type: number, change: (content: string) => string): Promise<Sheet> {
  const { entries, ...file } = readCfb(await xls.write!(workbook)), streams = [...entries].map(([name, entry]) => [name, (entry as CfbStream).read()] as const);
  const changed = streams.map(([name, bytes]) => {
    const data = Buffer.from(bytes), parts: Buffer[] = [];
    if (name !== 'Workbook') return [name, bytes] as const;
    for (let at = 0; at + 4 <= data.length; at += 4 + data.readUInt16LE(at + 2)) {
      const content = data.subarray(at + 4, at + 4 + data.readUInt16LE(at + 2));
      const now = data.readUInt16LE(at) === type ? Buffer.from(change(content.toString('hex')), 'hex') : content;
      expect(now).toHaveLength(content.length);      // or the places of the sheets would be others
      parts.push(data.subarray(at, at + 4), now);
    }
    return [name, Uint8Array.from(Buffer.concat(parts))] as const;
  });
  return (await xls.read!(writeCfb({ ...file, entries: changed }))).sheets[0]!;
}

test('how many are at the top is behind what the template says, where that says nothing', async () => {
  // Without formulas and a look, active, of the template 5 with 16 empty bytes; then the length, flags for the top and for percent, and 20
  const rule = `0500${'0000'.repeat(2)}${'00'.repeat(6)}0000` + `01010005001000${''.padEnd(30, '0')}0400000314000000`;
  const { conditions } = await readAs(withRule(BAR), RECORD.CF12, (content) => (content.slice(0, 24) + rule).padEnd(content.length, '0'));
  expect(conditions![0]!.rule).toEqual({ type: 'top', rank: 20, percent: true });
});

test('the field of a table that a filter is in says which column it is of', async () => {
  const columns = { 1: { type: 'values', values: ['3'] } satisfies FilterColumn }, table = { table: 'T', columns: ['Name', 'Count'], rows: [['a', 1], ['b', 3]] };
  const workbook = book({ rows: [table] }), [sheet] = workbook.sheets, range = sheet!.tables![0]!.range;
  const withFilter = { ...workbook, sheets: [{ ...sheet!, tables: [{ ...sheet!.tables![0]!, filter: { range, columns } }] }] };
  const [own] = await recordsOf(filtered(columns[1]), RECORD.AutoFilter);
  const { tables } = await readAs(withFilter, RECORD.Feature11, (content) => {
    expect(content).toContain(own);
    return content.replace(own!, `0000${own!.slice(4)}`);
  });
  expect(tables![0]!.filter!.columns).toEqual(columns);
});

test('where a filter is, is no name of the workbook, nor are functions that are newer than the format', async () => {
  const names = (await xls.read!(await xls.write!(book({ filter: { range: 'A1:C3' } }, { names: { Own: "'My sheet'!$A$1" } })))).names;
  expect(names.map(({ name }) => name)).toEqual(['Own']);
});
