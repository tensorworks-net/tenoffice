import { expect, onTestFinished, test } from 'vitest';
import { LIMITS, setLimits } from '../../core/limits.ts';
import { writeCfb } from '../../core/package/cfb.ts';
import { recordsOf, seen, type Fill } from '../lotus/testing.ts';
import type { Workbook } from '../model.ts';
import { readQuattro } from './index.ts';
import { numberOfWord, translated } from './numbers.ts';

const END = [0x01] as const, GENERAL = 0xf1;
const names = ({ sheets }: Workbook): string[] => sheets.map(({ name }) => name);
const columns = ({ sheets }: Workbook, sheet = 0): unknown[] => [...sheets[sheet]!.grid.columnInfos].map(({ at, count, info }) => [at, count, info]);
const version = (number: number): readonly [number, Fill] => [0x00, (out) => out.u16(number)];
const counted = (text: string): Fill => (out) => out.u8(text.length).latin(text).u8(0);

test('version 4 for DOS: the records of Lotus, with text that is counted', () => {
  const at = (column: number, row: number, format: number, rest: Fill): Fill => (out) => rest(out.u8(format).u8(column).u8(0).u16(row));
  const book = readQuattro(recordsOf(version(0x5120), [0x08, (out) => out.u16(1).u8(16)],
    [0x0f, at(0, 0, GENERAL, (out) => counted('Gr\x94\xe1e')(out.latin('"')))], [0x0d, at(1, 0, 0xd4, (out) => out.u16(32540))], [0x0e, at(2, 0, 0xc1, (out) => out.f64(1234.5))],
    [0x10, at(0, 1, GENERAL, (out) => out.f64(0).zeros(4))], [0x33, at(0, 1, GENERAL, counted('yes'))], END));
  expect(seen(book)).toEqual({ A1: ['Größe', undefined, 'right'], B1: [32540, 'mm/dd/yy'], C1: [1234.5, '#,##0.0_);(#,##0.0)'], A2: 'yes' });
  expect(columns(book)).toEqual([[1, 1, { width: 16.7109375 }]]);
});

test('version 5 for DOS has sheets, and styles instead of formats', () => {
  const at = (column: number, sheet: number, row: number, style: number, rest: Fill): Fill => (out) => rest(out.u8(column).u8(sheet).u16(row).u16(style));
  const book = readQuattro(recordsOf(version(0x5121), [0xd8, (out) => out.u16(0).u16(0x108).zeros(15).u8(0xb2).zeros(2)], [0xc9, (out) => out.zeros(16).u16(0x208).zeros(15).u8(0x10).zeros(2)],
    [0xdc, (out) => out.u16(0)], [0x0d, at(0, 0, 0, 0xff0f, (out) => out.u16(5))], [0xdd], [0xdc, (out) => out.u16(1)], [0xde, counted('Costs')], [0xe2, (out) => out.u16(0).u8(5)],
    [0x0e, at(0, 1, 0, 0x108, (out) => out.f64(0.5))], [0x10, at(1, 1, 0, 0x208, (out) => out.f64(0).zeros(3))], [0x33, at(1, 1, 0, 0x208, counted('text'))], [0xdd], END));
  expect(names(book)).toEqual(['A', 'Costs']);
  expect([seen(book), seen(book, 1)]).toEqual([{ A1: 5 }, { A1: [0.5, '0.00%'], B1: ['text', '0E+00'] }]);
  expect(columns(book, 1)).toEqual([[0, 1, { width: 5.7109375 }]]);
});

const cell = (column: number, sheet: number, row: number, style: number, rest: Fill): Fill => (out) => rest(out.u8(column).u8(sheet).u16(row).u16(style << 3));
const windows = (number: number): Uint8Array => recordsOf(version(number),
  [0xe6, (out) => out.u16(8).latin("TMonth' 'D', 'YYYY\0")], ...[[0x02, 2], [0x32, 0], [0x78, 0], [0x08, 0]].map(([format, flags]): readonly [number, Fill] => [0xce, (out) => out.u8(format!).u8(flags!).zeros(10)]),
  [0xca, (out) => out.u8(0)], [0xcc, (out) => out.latin('A\0')], [0xd4, (out) => out.u16(1080)], [0xd8, (out) => out.u16(1).u16(0x8000 | 2160)],
  [0x0f, cell(0, 0, 0, 1, (out) => out.u8(0).latin('Caf\xe9\0'))], [0x0f, cell(1, 0, 0, 1, (out) => out.latin("'left\0"))], [0x0d, cell(2, 0, 0, 2, (out) => out.u16(7))], [0xcb],
  [0xca, (out) => out.u8(1)], [0xcc, (out) => out.latin('Second\0')], [0x0e, cell(0, 1, 2, 3, (out) => out.f64(32540))], [0x0e, cell(1, 1, 2, 4, (out) => out.f64(32540))],
  [0x8010, cell(2, 1, 2, 0, (out) => out.f64(0).u16(0).zeros(4))], [0x33, cell(2, 1, 2, 0, (out) => out.u8(0).latin('done\0'))], [0xcb], END);

test('versions for Windows, by themselves or in a compound file', () => {
  for (const file of [windows(0x1001), windows(0x1002), writeCfb({ entries: [['PerfectOffice_MAIN', windows(0x1007)]] })]) {
    const book = readQuattro(file);
    expect(names(book)).toEqual(['A', 'Second']);
    expect(seen(book)).toEqual({ A1: ['Café', undefined, 'center'], B1: ['left', undefined, 'center'], C1: [7, '$#,##0.00_);($#,##0.00)'] });
    expect(seen(book, 1)).toEqual({ A3: [32540, 'mmmm" "d", "yyyy'], B3: [32540, 'm/d/yy'], C3: 'done' });
    expect([book.sheets[0]!.defaults, columns(book)]).toEqual([{ columnWidth: 10.2857 }, [[1, 1, { width: 20.5714 }]]]);
  }
});

// ---- version 9 and later ----

const said = (text: string, looks = 0): Fill => (out) => { out.u16(text.length).u8(looks ? 2 : 0).latin(text).u8(0); if (looks) out.u16(looks).zeros(looks - 2); };
function qpw(...cells: readonly (readonly [number, Fill?])[]): Uint8Array<ArrayBuffer> {
  const style = (format: number, side = 0): Fill => (out) => out.u16(1).u16(format).u16(side).zeros(24);
  return writeCfb({ entries: [['NativeContent_MAIN', recordsOf([0x01, (out) => out.latin('QPW9').zeros(10)], [0x0a, (out) => { out.u32(4); for (const fill of [style(2), style(0xc2, 3), style(9), style(0x162)]) fill(out); }],
    [0x08, (out) => out.u16(0).u16(0).latin("N9,990.0' km'\0")], [0x407, (out) => { out.u32(3).zeros(8); said('first')(out); said('styled', 6)(out); said('last')(out); }],
    [0x601, (out) => said('Data')(out.u16(0).zeros(16))], [0x633, (out) => out.u32(1).u16(1440)], [0x635, (out) => out.u32(3).u32(4).u16(0)], [0x61d, (out) => out.u32(0).u32(1).u32(5).u32(6)],
    [0xa01, (out) => out.u16(0).zeros(8)], ...cells, [0xa02], [0x602], [0x02])]] });
}

test('version 9 has all text in one list and cells by column', () => {
  const book = readQuattro(qpw([0xc01, (out) => {
    out.u32(1).u32(12).u8(0x87).u16(1).u32(2).u8(0x41).u16(2);
    out.u8(0xc3).u16(1).u16(2).u16(5).u16(0xfffb).u8(0x65).u16(3).f64(1).f64(0.5).u8(0x84).u16(2).u32((32540 << 2) | 2);
    out.u8(0xc7).u16(0).u16(2).u32(3).u32(1).u8(0x88).u16(3).f64(12.5).u16(0).u32(1).u8(0x08).f64(0).u16(0).u32(2);
  }], [0xc02, (out) => said('result')(out.u16(0).u32(13))]));
  expect(names(book)).toEqual(['Data']);
  const money = '$#,##0.00_);($#,##0.00)';
  expect(seen(book)).toEqual({
    A2: ['styled', money, 'right'], A5: [5, money, 'right'], A6: [-5, money, 'right'], A7: 1, A8: 1.5, A9: 2, A10: [32540, 'mm/dd/yyyy'], A11: 'last', A12: 'first', A13: [12.5, '#,##0.0" km"'], A14: 'result',
  });
  expect(columns(book)).toEqual([[1, 1, { width: 13.7143 }], [3, 2, { hidden: true }]]);
  expect(book.sheets[0]!.merges).toEqual(['A6:B7']);
});

test('formats of ones own, in the language of Excel', () => {
  expect(['TMonth\' \'D\', \'YYYY', 'Twday, dd-mon-yy hh:mi ampm', "N'up '9,999.00;N'none';N'down '0", 'N0.0%', 'N0\\x', 'Gothic', 'N'].map(translated)).toEqual([
    'mmmm" "d", "yyyy', 'ddd, dd-mmm-yy hh:m AM/PM', '"up "#,###.00;"down "0;"none"', '0.0%', '0"x"', undefined, undefined,
  ]);
  const own = new Map([[1, 'own']]);
  expect([0x02, 0x04, 0x08, 0x0f, 0x22, 0x43, 0x61, 0x80, 0xa2, 0x122, 0x132, 0x140, 0x171, 0x1f0].map((format) => numberOfWord(format, own))).toEqual([
    undefined, ';;;', 'dddd, mmmm d, yyyy', 'mmm-yyyy', '0.00', '0.000_);(0.000)', '#,##0.0', '#,##0_);(#,##0)', '$#,##0.00', '0.00%', '0.00E+00', '# ??/??', 'own', undefined,
  ]);
});

test('what is no spreadsheet, is locked or ends early', () => {
  const damaged = expect.objectContaining({ name: 'DocumentError', reason: 'damaged' }) as Error;
  for (const data of [new Uint8Array(), new Uint8Array(30), recordsOf(version(0x0404), END), writeCfb({ entries: [['Other', new Uint8Array(9)]] }), recordsOf(version(0x1002))]) expect(() => readQuattro(data)).toThrow(damaged);
  for (const number of [0x5120, 0x1001]) expect(() => readQuattro(recordsOf(version(number), [0x4b, (out) => out.zeros(20)], END))).toThrow(expect.objectContaining({ reason: 'unsupported' }));
});

test('a series of cells that never ends', () => {
  setLimits({ repeated: 1000 });
  onTestFinished(() => { setLimits(LIMITS); });
  const warnings: string[] = [], series = (row: number): readonly [number, Fill] => [0xc01, (out) => out.u32(row).u32(65_535).u8(0x63).u16(65_535).u16(1).u16(0)];
  const book = readQuattro(qpw(series(0), series(5000), [0xc01, (out) => out.u32(9000).u32(1).u8(3).u16(7)]), { onWarning: ({ message }) => { warnings.push(message); } });
  expect(Object.keys(seen(book))).toHaveLength(1000 - 5 + 1); // three columns and the width of a merged cell are of the thousand as well
  expect(warnings).toEqual(['The file repeats more than there is room for: something is missing']);
});
