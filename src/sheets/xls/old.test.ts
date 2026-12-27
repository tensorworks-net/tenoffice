// Files of the versions before Excel 97.
import { expect, test } from 'vitest';
import type { Writer } from '../../core/ole/biff/bytes.ts';
import { C } from '../../core/ole/chart/records.ts';
import { plainText } from '../../core/text/text.ts';
import type { Sheet, SheetDrawing, Workbook } from '../model.ts';
import { xls } from './index.ts';
import { END, stream, string, type TestRecord } from './testing.ts';

const SHEET = 0x10;
const read = async (...records: readonly TestRecord[]): Promise<Workbook> => xls.read!(stream(...records));
const valuesOf = ({ grid }: Sheet): unknown[] =>
  [...grid.cells()].map(([, , { value, formula }]) => (formula === undefined ? value : `=${formula}`));

test('Excel 2: a file is one sheet, and cells have their look with them', async () => {
  const cell = [0, 0, 0] as const, { sheets: [sheet] } = await read(
    [0x09, (out) => out.u16(2).u16(SHEET)],
    [0x02, (out) => out.u16(0).u16(0).bytes([0, 0, 0]).u16(42)],
    [0x03, (out) => out.u16(0).u16(1).bytes(cell).f64(1.5)],
    [0x04, (out) => string(out.u16(1).u16(0).bytes(cell), 'text')],
    [0x05, (out) => out.u16(1).u16(1).bytes(cell).u8(1).u8(0)],
    [0x06, (out) => out.u16(2).u16(0).bytes(cell).f64(43.5).u8(0).u8(9).bytes([0x44, 0, 0xc0, 0, 0x44, 0, 0xc0, 1, 0x03])],
    END,
  );
  expect(valuesOf(sheet!)).toEqual([42, 1.5, 'text', true, '=A1+B1']);
});

test('Excel 2: rows and columns have a look, and the first XF is only one of those in use', async () => {
  const { styles, sheets: [sheet] } = await read(
    [0x09, (out) => out.u16(2).u16(SHEET)],
    [0x31, (out) => string(out.u16(220).u16(0), 'Arial')],
    [0x43, (out) => out.bytes([0, 0, 0x40, 0x80])],            // shaded
    [0x43, (out) => out.bytes([0, 0, 0x40, 0x03])],            // on the right
    [0x43, (out) => out.bytes([0, 0, 0x40, 0])],
    [0x24, (out) => out.u8(0).u8(2).u16(20 * 256)],
    [0x20, (out) => out.u16(1).u16(3).bytes([0x41, 0, 0, 0x42, 0, 0]).u16(0)],
    [0x08, (out) => out.u16(0).u16(0).u16(2).u16(0x8000 | 465).u16(0).u8(1).u16(0).bytes([0x40, 0, 0]).u16(0)],
    [0x08, (out) => out.u16(1).u16(0).u16(2).u16(400).u16(0).u8(0).u16(0)],
    [0x01, (out) => out.u16(0).u16(0).bytes([0x42, 0, 0])],
    [0x01, (out) => out.u16(1).u16(0).bytes([0x40, 0, 0x80])],
    END,
  );
  const shaded = { fill: { type: 'pattern', pattern: 'gray125' } }, { grid } = sheet!;
  expect(styles['Normal']!.format).toEqual({ font: { font: { latin: 'Arial' }, size: 11 } });
  expect([...grid.columns()]).toEqual([
    [0, 1, { width: 20, custom: true }], [1, 1, { width: 20, custom: true, format: { align: { horizontal: 'right' } } }],
    [2, 1, { width: 20, custom: true }],
  ]);
  expect([...grid.rows()]).toEqual([[0, 1, { height: 23.25, format: shaded }], [1, 1, { height: 20, custom: true }]]);
  expect([grid.cell(0, 0)?.format, grid.cell(1, 0)?.format]).toEqual([{}, shaded]);
});

test('Excel 2: references between the marks of another sheet are to that one', async () => {
  const link = [0x1a, 0, 0, 0, 0, 1, 0, 0, 0x44, 6, 0, 2, 0x1b, 0, 0, 0], { sheets: [sheet], externals } = await read(
    [0x09, (out) => out.u16(2).u16(SHEET)],
    [0x17, (out) => string(out, '\x01My Data.XLS')],
    [0x06, (out) => out.u16(0).u16(0).bytes([0, 0, 0]).f64(1).u8(0).u8(link.length + 5).bytes([...link, 0x44, 0, 0, 1, 0x03])],
    END,
  );
  expect(valuesOf(sheet!)).toEqual(["='[1]My Data'!$C$7+$B$1"]);
  expect(externals).toMatchObject([{ target: 'My%20Data.XLS', sheets: [{ name: 'My Data' }] }]);
});

test('Excel 3: links to cells go through names that nobody gave', async () => {
  const link = (name: number): number[] =>
    [0x1a, 0, 0, 0, 0, 1, 0, name < 2 ? 1 : 2, 0, 0, 0, 0x43, name % 2 + 1, ...Array<number>(9).fill(0), 0x1b, 0, 0, 0, 0];
  const formula = (row: number, tokens: readonly number[]): TestRecord =>
    [0x206, (out) => out.u16(row).u16(0).u16(0).f64(1).u16(0).u16(tokens.length).bytes(tokens)];
  const { sheets: [sheet], names, externals } = await read(
    [0x209, (out) => out.u16(0).u16(SHEET).u16(0)],
    [0x17, (out) => string(out, '\x02')],
    [0x17, (out) => string(out, '\x01OTHER.XLS')],
    [0x223, (out) => string(out.u16(0), '\x01A1').u16(4).bytes([0x2c, 6, 0, 0])],
    [0x223, (out) => string(out.u16(0), 'rate')],
    [0x218, (out) => out.u16(1).u8(0).u8(3).u16(4).latin('\x01A2').bytes([0x2c, 1, 0, 1])],
    [0x218, (out) => out.u16(0).u8(0).u8(4).u16(link(0).length).latin('mine').bytes(link(0))],
    formula(0, link(0)), formula(1, link(1)), formula(2, link(2)), formula(3, link(3)),
    END,
  );
  expect(valuesOf(sheet!)).toEqual(['=$B$2', '=mine', '=[1]OTHER!$A$7', '=[1]!rate']);
  expect(names).toEqual([{ name: 'mine', formula: `${sheet!.name}!$B$2` }]);
  expect(externals).toMatchObject([{ target: 'OTHER.XLS', names: [{ name: 'rate' }] }]);
});

test('Excel 4: fonts, formats and cells refer to each other by number', async () => {
  const { sheets: [sheet], ...book } = await read(
    [0x409, (out) => out.u16(0).u16(SHEET).u16(0)],
    [0x231, (out) => string(out.u16(200).u16(0).u16(0x7fff), 'Arial')],
    [0x231, (out) => string(out.u16(240).u16(1).u16(0x7fff), 'Times')],
    [0x41e, (out) => string(out.u16(0), 'General')],
    [0x41e, (out) => string(out.u16(0), '0.00')],
    [0x443, (out) => out.u8(0).u8(0).u16(0xfff5).u8(0x20).u8(0).u16(0xce00).zeros(4)],
    [0x443, (out) => out.u8(1).u8(1).u16(1).u8(0x20).u8(0x0c).u16(0xce00).zeros(4)],
    [0x203, (out) => out.u16(0).u16(0).u16(1).f64(3)],
    END,
  );
  expect(sheet?.grid.cell(0, 0)).toMatchObject({
    value: 3, format: { number: '0.00', font: { bold: true, size: 12, font: { latin: 'Times' } } },
  });
  expect(book.styles['Normal']?.format.font?.font?.latin).toBe('Arial');
});

const FIVE: TestRecord = [0x809, (out) => out.u16(0x500).u16(5).u16(0).u16(0)];
const FIVE_SHEET: TestRecord = [0x809, (out) => out.u16(0x500).u16(SHEET).u16(0).u16(0)];

// The place of the sheet is right behind the globals, which are always as long here.
const five = (...records: readonly TestRecord[]): Promise<Workbook> =>
  read(FIVE, [0x85, (out) => string(out.u32(12 + 13 + 4 + 4).u16(0), 'Old')], END, FIVE_SHEET, ...records, END);

test('Excel 95: a sheet of macros is left out, and that is said', async () => {
  const sheetOf = (name: string, type: number): TestRecord => [0x85, (out) => string(out.u32(1).u8(0).u8(type), name)], warnings: unknown[] = [];
  const book = await xls.read!(stream(FIVE, sheetOf('Module1', 6), sheetOf('Old', 0), END, FIVE_SHEET, END, FIVE_SHEET, END), {
    onWarning: ({ message, where }) => warnings.push([message, where]),
  });
  expect(book.sheets.map(({ name }) => name)).toEqual(['Old']);
  expect(warnings).toEqual([['Macros of Excel 95 are left out', 'Module1']]);
});

test('Excel 95: an object says all of itself in one record', async () => {
  const { sheets: [sheet] } = await five([0x5d, (out) => {
    out.u32(1).u16(6).u16(7).u16(0x0611);                     // a text box, number 7, that is printed
    for (const part of [1, 512, 2, 128, 3, 0, 4, 0]) out.u16(part);
    out.u16(0).zeros(6).bytes([8, 24, 1, 0]).bytes([0x40, 0, 0, 1]).u16(0);
    out.u16(5).u16(0).u16(16).u32(0).u16(0x0212).u16(0).zeros(12).latin('Hello').u8(0);
    out.u16(0).u16(0).u32(0).u16(5).u16(0).u32(0);
  }]);
  expect(sheet?.name).toBe('Old');
  const [found] = sheet!.drawings!;
  expect(found).toMatchObject({
    anchor: { from: { cell: 'B3' }, to: { cell: 'D5' } },
    drawing: { type: 'shape', id: '7', textBox: true, line: { fill: { type: 'solid', color: { rgb: '000000' } } } },
  });
  expect(found!.drawing.type === 'shape' && found!.drawing.text?.blocks).toHaveLength(1);
  expect([found!.printed, found!.move]).toEqual([undefined, 'absolute']);
});

test('Excel 95: a picture is the file behind what Windows had of it in memory, and objects have shadows and round corners', async () => {
  const wmf = [1, 0, 9, 0, 0, 3, 12, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0];
  const object = (kind: number, id: number, more: (out: Writer) => void): TestRecord => [0x5d, (out) => {
    out.u32(id).u16(kind).u16(id).u16(0x0614);
    for (const part of [1, 0, 2, 0, 3, 0, 4, 0]) out.u16(part);
    more(out.u16(0).zeros(6).bytes([8, 24, 1, 0]).bytes([0x40, 0, 0, 1]));
  }];
  const { media, sheets: [sheet] } = await five(
    object(8, 1, (out) => out.u16(2).zeros(16)),
    [0x7f, (out) => out.u16(2).u16(1).u32(8 + wmf.length).bytes([8, 0, 0x2b, 5, 0x2b, 5, 0x16, 9]).bytes(wmf)],
    object(9, 2, (out) => out.u16(2).u16(0x100).zeros(20)),
    [0xa9, (out) => { for (const point of [0, 0, 16384, 0, 0, 16384]) out.u16(point); }],
    object(2, 3, (out) => out.u16(8 << 2)),
  );
  const shadow = { effects: { outerShadow: { distance: 3 } } };
  expect(sheet!.drawings!.map(({ drawing }) => drawing)).toMatchObject([
    { type: 'picture', ...shadow }, { type: 'shape', ...shadow }, { type: 'shape', geometry: { preset: 'roundRect' } },
  ]);
  expect(Object.values(media).map(({ type, data }) => [type, [...data]])).toEqual([['image/x-wmf', wmf]]);
});

test('Excel 95: a button has neither the fill nor the corners that its record says, as in newer files', async () => {
  const { sheets: [sheet] } = await five([0x5d, (out) => {
    out.u32(1).u16(7).u16(1).u16(0x0216);
    for (const part of [1, 0, 2, 0, 3, 0, 4, 0]) out.u16(part);
    out.u16(0).zeros(6).bytes([0x43, 0x43, 1, 0]).bytes([0x40, 0, 0, 1]).u16(0x28);
    out.u16(2).u16(0).u16(16).u32(0).u16(0x0212).u16(0).zeros(12).latin('Go').u16(0).u16(0).u32(0).u16(2).u16(0).u32(0);
  }]);
  const [{ drawing, control }] = sheet!.drawings! as [SheetDrawing];
  expect(drawing).toMatchObject({ fill: { type: 'none' }, line: { fill: { type: 'none' } }, geometry: { preset: 'rect' } });
  expect(drawing.type === 'shape' && plainText(drawing.text!)).toBe('Go');
  expect(control).toContain('objectType="Button"');
});

const oldChart = async (width: number, height: number, plot: (out: Writer) => void) => {
  const node = (type: number, write: (out: Writer) => void, ...inside: readonly TestRecord[]): readonly TestRecord[] =>
    [[type, write], ...(inside.length ? [[C.Begin, () => {}], ...inside, [C.End, () => {}]] as const : [])];
  const sized = (count: number) => (out: Writer): Writer => out.zeros(count);
  const { sheets: [sheet] } = await five(
    [0x5d, (out) => {
      out.u32(1).u16(5).u16(3).u16(0x0611);                   // a chart, number 3
      for (const part of [1, 512, 2, 128, 3, 0, 4, 0]) out.u16(part);
      out.u16(0).zeros(6).bytes([24, 13, 1, 0]).bytes([10, 0, 1, 0]).u16(0).zeros(18); // yellow, with a red line
    }],
    [0x809, (out) => out.u16(0x500).u16(0x20).u16(0).u16(0)],
    ...node(C.Chart, (out) => out.u32(0).u32(0).u32(width * 65536).u32(height * 65536),
      ...node(C.Series, sized(8), [C.BRAI, (out) => out.u8(1).u8(1).zeros(6)], [C.SerToCrt, sized(2)]),
      ...node(C.AxisParent, plot, ...node(C.ChartFormat, sized(20), [C.Bar, (out) => out.u16(0).u16(150).u16(0)]))),
    END,
  );
  const drawing = sheet!.drawings![0]!.drawing;
  expect(drawing.type).toBe('chart');
  return drawing.type === 'chart' ? drawing.chart : undefined;
};

test('Excel 95: a chart without a frame has the background of its object', async () => {
  expect((await oldChart(400, 300, (out) => out.zeros(18)))?.area).toMatchObject({
    fill: { type: 'solid', color: { rgb: 'FFFF00' } }, line: { fill: { type: 'solid', color: { rgb: 'FF0000' } } },
  });
});

test('Excel 95: the plot rectangle of an embedded chart has room for the frame', async () => {
  // AxisParent fields and the corresponding XLSX manual layouts from Excel 2021.
  const plot = (x: number, y: number, w: number, h: number) => (out: Writer) => out.u16(0).u32(x).u32(y).u32(w).u32(h);
  const wide = await oldChart(300.75, 180.75, plot(399, 554, 3274, 2771));
  const small = await oldChart(240.75, 120.75, plot(502, 848, 3087, 2119));
  expect(wide?.plotArea?.layout).toMatchObject({ inner: true, x: 33 / 300, y: 27.75 / 180, width: 240 / 300, height: 120 / 180 });
  expect(small?.plotArea?.layout).toMatchObject({ inner: true, x: 33 / 240, y: 27.75 / 120, width: 180 / 240, height: 60 / 120 });
});

test('Excel 3: a chart has its background, and a warning that its series are missing', async () => {
  const warnings: string[] = [], { sheets: [sheet] } = await xls.read!(stream(
    [0x209, (out) => out.u16(0).u16(0x20).u16(0)],
    [C.Chart, (out) => out.u32(0).u32(0).u32(400 * 65536).u32(300 * 65536)], [C.Begin, () => {}], [C.End, () => {}],
    END,
  ), { onWarning: ({ message }) => warnings.push(message) });
  expect(sheet!.drawings).toMatchObject([{ drawing: { type: 'chart', chart: { plots: [], series: [] } } }]);
  expect(warnings).toEqual(['A chart of Excel 4 or earlier is shown without its series']);
});

test('Excel 95: a long note goes on in more records, which have no place', async () => {
  const note = (row: number, column: number, length: number, text: string): TestRecord =>
    [0x1c, (out) => out.u16(row).u16(column).u16(length).latin(text)];
  const { sheets: [sheet] } = await five(note(1, 1, 10, 'first'), note(0xffff, 0, 5, ' more'), note(4, 0, 3, 'two'));
  expect(sheet!.comments!.map(({ cell, text }) => [cell, plainText(text)])).toEqual([['B2', 'first more'], ['A5', 'two']]);
});

test('Excel 95: a pane begins in a column that there is', async () => {
  const { sheets: [sheet] } = await five(
    [0x23e, (out) => out.u16(0x0e).u16(0).u16(0).u32(0)], [0x41, (out) => out.u16(0).u16(2).u16(2).u16(0x4000).u16(2)],
  );
  expect(sheet!.view).toMatchObject({ frozenRows: 2 });
  expect(sheet!.view!.paneTopLeft).toBeUndefined();           // it is right below what is frozen
});
