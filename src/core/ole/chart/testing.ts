// For tests: charts written as records, as old files have them.
import { ArtPictures } from '../art/index.ts';
import type { Writer } from '../biff/bytes.ts';
import { RECORD, Records, RecordWriter, writeBof } from '../biff/records.ts';
import type { Biff } from '../biff/text.ts';
import { UNICODE, writeShort } from '../biff/text.ts';
import type { Chart } from '../../chart/model.ts';
import { writeCfb } from '../../package/cfb.ts';
import { C } from './records.ts';
import { ChartReader } from './read.ts';

export type Write = (out: Writer) => unknown;
export interface Record { readonly type: number; readonly write: Write; readonly inside: readonly Record[] }
export const record = (type: number, write: Write = () => undefined, ...inside: Record[]): Record => ({ type, write, inside });

function put(records: RecordWriter, { type, write, inside }: Record): void {
  records.record(type, (out) => { write(out); });
  if (!inside.length) return;
  records.record(C.Begin);
  for (const one of inside) put(records, one);
  records.record(C.End);
}

export const PALETTE: Readonly<{ [index: number]: string }> = {
  8: '000000', 10: 'FF0000', 24: '9999FF', 25: '993366', 26: 'FFFFCC', 32: '000080', 62: '333399', 63: '333333',
};
export const font = (index: number) => ({ size: index });

// `values` and `categories` are what the chart was drawn from: a list for each series, trend lines and error bars among them.
export function chartOf(
  inside: readonly Record[], values: readonly (readonly number[])[] = [],
  { isNewer = false, biff = 8, categories = [] }: { isNewer?: boolean; biff?: Biff; categories?: readonly (readonly number[])[] } = {},
): Chart {
  const records = new RecordWriter();
  put(records, record(C.Chart, (out) => out.zeros(8).u32(400 * 65_536).u32(300 * 65_536), ...inside));
  [values, categories].forEach((lists, i) => {
    records.record(C.SIIndex, (out) => out.u16(i + 1));
    lists.forEach((list, column) => list.forEach((value, row) =>
      records.record(RECORD.Number, (out) => out.u16(row).u16(column).u16(0).f64(value))));
  });
  const reader = new ChartReader({ biff, text: UNICODE }, {
    font, code: () => undefined, formula: () => '', isNewer,
    art: { pictures: new ArtPictures(), scheme: (index) => (PALETTE[index] ? { rgb: PALETTE[index] } : undefined) },
  });
  const read = new Records(records.out.copy());
  while (read.move()) reader.read(read);
  return reader.finish()!.chart;
}

export const fontX = (index: number): Record => record(C.FontX, (out) => out.u16(index));
export const frame = (pattern: number, line: number): Record => record(C.Frame, (out) => out.u32(0),
  record(C.LineFormat, (out) => out.u32(0).u16(line).u16(0).u16(0).u16(8)),
  record(C.AreaFormat, (out) => out.u32(0).u32(0).u16(pattern).u16(0).u16(8).u16(8)));
export const text = (link: number, ...inside: Record[]): Record => record(C.Text, (out) => out.u8(2).u8(2).u16(1).zeros(20).u16(1 | 4).u16(0x4d).u16(0).u16(0),
  ...inside, ...(link ? [record(C.ObjectLink, (out) => out.u16(link).u16(0).u16(0xffff))] : [record(C.Pos, (out) => out.zeros(20))]));
export const series = (number: number, name: string, ...inside: Record[]): Record => record(C.Series, (out) => out.zeros(12),
  record(C.BRAI, (out) => out.u8(0).u8(1).zeros(6)), record(C.SeriesText, (out) => writeShort(out.u16(0), name)),
  record(C.DataFormat, (out) => out.u16(0xffff).u16(0).u16(number).u16(0)), record(C.SerToCrt, (out) => out.u16(0)), ...inside);
export const plotOf = (type: number, write: Write, ...inside: Record[]): Record => record(C.ChartFormat, (out) => out.zeros(20), record(type, write), ...inside);
export const columns = (...inside: Record[]): Record => plotOf(C.Bar, (out) => out.u16(0).u16(150).u16(0), ...inside);
export const axis = (kind: number, ...inside: Record[]): Record => record(C.Axis, (out) => out.u16(kind).zeros(16), ...inside);
export const axes = (...inside: Record[]): Record => record(C.AxisParent, (out) => out.zeros(18), ...inside);

// ---- what Excel 2007 and later say in XML ----

export const NAMESPACE = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
export const xml = (out: Writer, text: string): unknown => out.u32(1234).u32(text.length).bytes(new TextEncoder().encode(text));
export const shape = (content: string, of = 0): Record => record(C.ShapePropsStream, (out) =>
  xml(out.u16(0x8a4).zeros(10).u16(of).u16(0), content && `<a:spPr ${NAMESPACE}>${content}</a:spPr>`));
export const words = (content: string): Record => record(C.TextPropsStream, (out) => xml(out.u16(0x8a5).zeros(10),
  content && `<a:txPr ${NAMESPACE}><a:bodyPr/><a:p><a:pPr><a:defRPr ${content}/></a:pPr></a:p></a:txPr>`));
export const color = (name: string): string => `<a:solidFill><a:schemeClr val="${name}"/></a:solidFill>`;
export const property = (of: number, type: number, number: number, write: Write): Record => record(C.CrtMlFrt, (out) =>
  write(out.u16(0x89e).zeros(10).u32([4, 4, 6, 16, 8, 8, 6][type]! + 4).u16(0).u16(of).u8(type).u8(0).u16(number)));

// ---- a whole object ----

const cell = (row: number, column: number, format = 0) => (out: Writer): Writer => out.u16(row).u16(column).u8(0).u16(format);
const inside = (records: RecordWriter, write: () => void): void => {
  records.record(C.Begin);
  write();
  records.record(C.End);
};

export const LATER = -1;                          // when it is known

// A chart of Microsoft Graph: three rows of numbers and three columns, of which the last of each is left out.
// `sheet` is where the file says that it begins, `kind` whose it is.
export function graph({ inRows = false, sheet = 0, colors = 3, kind = 0x8000 } = {}): Uint8Array {
  const records = new RecordWriter();
  writeBof(records, 5);
  if (sheet) records.record(RECORD.BoundSheet, (out) => writeShort(out.u32(sheet).u8(0).u8(2), 'Chart'));
  records.record(RECORD.Font, (out) => writeShort(out.u16(400).u16(2).u16(0x7fff).u16(700).zeros(8), 'Arial'));
  records.record(RECORD.EOF);
  if (sheet === LATER) return graph({ inRows, sheet: records.out.length, colors, kind });
  writeBof(records, kind);
  records.record(RECORD.Palette, (out) => { out.u16(56); for (let i = 0; i < 56; i++) out.bytes([i, i, i, 0]); });
  records.record(C.ClrtClient, (out) => out.u16(colors).bytes([1, 2, 3, 0, 4, 5, 6, 0, 7, 8, 9, 0].slice(0, colors * 4)));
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
      for (const kind of [0, 1]) records.record(C.Axis, (out) => out.u16(kind).zeros(16));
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
