import { expect, test } from 'vitest';
import type { Chart } from '../../chart/model.ts';
import { writeCfb } from '../../package/cfb.ts';
import type { Writer } from '../biff/bytes.ts';
import { RECORD, RecordWriter, writeBof } from '../biff/records.ts';
import { writeShort } from '../biff/text.ts';
import { C } from './records.ts';
import { fitChart, readChartObject } from './object.ts';

const cell = (row: number, column: number, format = 0) => (out: Writer): Writer => out.u16(row).u16(column).u8(0).u16(format);
const inside = (records: RecordWriter, write: () => void): void => {
  records.record(C.Begin);
  write();
  records.record(C.End);
};

const LATER = -1;                          // when it is known

// A chart of Microsoft Graph: three rows of numbers and three columns, of which the last of each is left out.
// `sheet` is where Excel says that a sheet of its own begins.
function graph({ inRows = false, sheet = 0 } = {}): Uint8Array {
  const records = new RecordWriter();
  writeBof(records, 5);
  if (sheet) records.record(RECORD.BoundSheet, (out) => writeShort(out.u32(sheet).u8(0).u8(2), 'Chart'));
  records.record(RECORD.Font, (out) => writeShort(out.u16(400).u16(2).u16(0x7fff).u16(700).zeros(8), 'Arial'));
  records.record(RECORD.EOF);
  if (sheet === LATER) return graph({ inRows, sheet: records.out.length });
  writeBof(records, 0x8000);
  records.record(RECORD.Palette, (out) => { out.u16(56); for (let i = 0; i < 56; i++) out.bytes([i, i, i, 0]); });
  records.record(C.ClrtClient, (out) => out.u16(3).bytes([1, 2, 3, 0, 4, 5, 6, 0, 7, 8, 9, 0]));
  records.record(0x1052, (out) => out.u32(0));
  records.record(0x1053, (out) => out.u16(0).u16(3));
  records.record(0x1054, (out) => out.u16(0).u16(3));
  records.record(0x1055, (out) => out.u8(inRows ? 1 : 0).zeros(5));
  ['East', 'West', 'North'].forEach((name, i) => records.record(0x04, (out) => writeShort(cell(0, i + 1)(out), name)));
  ['Q1', 'Q2', 'Q3'].forEach((name, i) => records.record(0x04, (out) => writeShort(cell(i + 1, 0)(out), name)));
  for (let row = 1; row <= 3; row++) {
    for (let column = 1; column <= 3; column++) records.record(0x03, (out) => cell(row, column, 10)(out).f64(row * 10 + column));
  }
  records.record(C.Chart, (out) => out.u32(0).u32(0).u32(400 * 65536).u32(300 * 65536));
  inside(records, () => {
    for (let i = 1; i <= 3; i++) {
      records.record(C.Series, (out) => out.zeros(12));
      inside(records, () => {
        for (const [of, line] of [[0, i], [1, i], [2, 0], [3, 0]] as const) {
          records.record(C.BRAI, (out) => out.u8(of).u8(of === 3 ? 0 : 2).u16(0).u16(0).u16(line));
        }
        records.record(C.SerToCrt, (out) => out.u16(0));
      });
    }
    records.record(C.AxisParent, (out) => out.zeros(18));
    inside(records, () => {
      records.record(C.ChartFormat, (out) => out.zeros(20));
      inside(records, () => records.record(C.Bar, (out) => out.u16(0).u16(150).u16(0)));
    });
    records.record(C.Text, (out) => out.u8(2).u8(2).u16(1).u32(0).zeros(16).u16(1).u16(0x4d).u16(0).u16(0));
    inside(records, () => {
      records.record(C.FontX, (out) => out.u16(0));
      records.record(C.SeriesText, (out) => writeShort(out.u16(0), 'Sales'));
      records.record(C.ObjectLink, (out) => out.u16(1).u16(0).u16(0));
    });
  });
  records.record(RECORD.EOF);
  return writeCfb({ entries: [['Workbook', records.out.copy()]] });
}

test('a graph has its data from its own sheet', () => {
  const found = readChartObject(graph())!;
  expect(found).toMatchObject({ width: 400, height: 300, chart: { plots: [{ type: 'bar' }] } });
  expect(found.chart.series.map(({ name, categories, values }) => [name?.values, categories?.values, values])).toEqual([
    [['East'], ['Q1', 'Q2'], { values: [11, 21], format: '0.00%' }],
    [['West'], ['Q1', 'Q2'], { values: [12, 22], format: '0.00%' }],
  ]);
});

test('series of a graph may be the rows', () => {
  expect(readChartObject(graph({ inRows: true }))!.chart.series.map(({ name, values }) => [name?.values, values?.values])).toEqual([
    [['Q1'], [11, 12]], [['Q2'], [21, 22]],
  ]);
});

test('colors of series come from the palette, those that are automatic from the document', () => {
  const file = graph(), title = (found: ReturnType<typeof readChartObject>): unknown => found?.chart.title?.font?.color;
  expect(readChartObject(file)!.chart.series.map(({ fill }) => fill)).toEqual([
    { type: 'solid', color: { rgb: '101010' } }, { type: 'solid', color: { rgb: '111111' } },
  ]);
  expect(title(readChartObject(file))).toEqual({ rgb: '010203' });
  expect(title(readChartObject(file, { text: { theme: 'tx1' } }))).toEqual({ theme: 'tx1' });
  expect(title(readChartObject(graph({ sheet: LATER }), { text: { theme: 'tx1' } }))).toEqual({ rgb: '010203' }); // Excel's
});

test('lines that are automatic have the color of text in the window, as the chart says', () => {
  const lineOf = (chart: Chart): unknown => chart.series[0]!.line!.fill;
  expect(lineOf(readChartObject(graph())!.chart)).toEqual({ type: 'solid', color: { rgb: '070809' } });
  expect(lineOf(readChartObject(graph(), { text: { theme: 'tx1' } })!.chart)).toEqual({ type: 'solid', color: { theme: 'tx1' } });
});

test('a chart shown larger has larger text', () => {
  expect(fitChart(readChartObject(graph())!, { width: 800, height: 600 }).title?.font?.size).toBe(40);
});

test('what is no chart is none', () => {
  expect(readChartObject(new Uint8Array(600))).toBeUndefined();
  expect(readChartObject(writeCfb({ entries: [['Workbook', new Uint8Array(100)]] }))).toBeUndefined();
  const file = graph();
  for (let i = 512; i < file.length; i += 97) {
    const damaged = file.slice();
    damaged[i] = 255 - damaged[i]!;
    try { readChartObject(damaged); } catch (error) { expect((error as Error).name).toMatch(/Cfb|Damaged/); }
  }
});
