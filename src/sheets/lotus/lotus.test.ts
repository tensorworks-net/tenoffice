import { expect, onTestFinished, test } from 'vitest';
import { LIMITS, setLimits } from '../../core/limits.ts';
import type { Writer } from '../../core/ole/biff/bytes.ts';
import { readLotus } from './index.ts';
import { extended, numberOf, packed, small } from './numbers.ts';
import { recordsOf, seen, type Fill } from './testing.ts';
import { decodeLics, decodeLmbcs } from './text.ts';
import { Reader } from '../../core/ole/biff/bytes.ts';

const GENERAL = 0xf1, NA = -Infinity;
const columns = (sheet: { grid: { columnInfos: Iterable<unknown> } }): unknown[] => [...sheet.grid.columnInfos].map((stretch) => { const { at, count, info } = stretch as { at: number; count: number; info: unknown }; return [at, count, info]; });

// ---- version 1 and 2 ----

const old = (column: number, row: number, format: number, rest: Fill): Fill => (out) => rest(out.u8(format).u16(column).u16(row));
const VERSION: Fill = (out) => out.u16(0x0406), END = [0x01] as const;

test('a sheet of version 2: numbers, labels with a side, results of formulas and dates', () => {
  const warnings: string[] = [], book = readLotus(recordsOf([0x00, VERSION],
    [0x07, (out) => out.zeros(4).u8(0x71).u8(0).u16(12).zeros(23)], [0x08, (out) => out.u16(1).u8(20)], [0x64, (out) => out.u8(0b100).zeros(31)],
    [0x0f, old(0, 0, GENERAL, (out) => out.latin("'Name\0"))], [0x0f, old(1, 0, GENERAL, (out) => out.latin('"Count\0'))],
    [0x0f, old(2, 0, GENERAL, (out) => out.latin('^Mid\0'))], [0x0f, old(3, 0, GENERAL, (out) => out.latin('\\-\0'))],
    [0x0d, old(0, 1, GENERAL, (out) => out.u16(0xfff9))], [0x0e, old(1, 1, 0x82, (out) => out.f64(1.5))], [0x0e, old(2, 1, 0xa2, (out) => out.f64(-2))], [0x0d, old(3, 1, 0xf2, (out) => out.u16(32540))],
    [0x10, old(0, 2, GENERAL, (out) => out.f64(3).u16(2).u16(0))], [0x10, old(1, 2, GENERAL, (out) => out.f64(Infinity).u16(0))], [0x33, old(1, 2, GENERAL, (out) => out.latin("'Even\0"))],
    [0x0e, old(2, 2, GENERAL, (out) => out.f64(NA))], [0x0e, old(3, 2, GENERAL, (out) => out.f64(Infinity))], END), { onWarning: ({ message }) => { warnings.push(message); } });
  expect(book.sheets.map(({ name }) => name)).toEqual(['Sheet1']);
  expect(seen(book)).toEqual({
    A1: 'Name', B1: ['Count', undefined, 'right'], C1: ['Mid', undefined, 'center'], D1: ['-', undefined, 'fill'],
    A2: -7, B2: [1.5, '0.00'], C2: [-2, '$#,##0.00_);($#,##0.00)'], D2: [32540, 'dd-mmm-yy'],
    A3: 3, B3: "'Even", C3: { error: '#N/A' }, D3: { error: '#VALUE!' },
  });
  expect(book.sheets[0]!.defaults).toEqual({ columnWidth: 12.7109375 });
  expect(columns(book.sheets[0]!)).toEqual([[1, 1, { width: 20.7109375 }], [2, 1, { hidden: true }]]);
  expect(warnings).toEqual(['Formulas are here with their results only']);
});

test('the format of all cells that have none', () => {
  const book = readLotus(recordsOf([0x00, VERSION], [0x07, (out) => out.zeros(4).u8(0x31).u8(0).u16(9).zeros(23)], [0x0d, old(0, 0, 0xff, (out) => out.u16(1))], [0x0d, old(1, 0, GENERAL, (out) => out.u16(1))], END));
  expect(seen(book)).toEqual({ A1: [1, '0.0%'], B1: 1 });
});

test('accents, in the character set of Lotus or in another', () => {
  const file = recordsOf([0x00, VERSION], [0x0f, old(0, 0, GENERAL, (out) => out.latin("'Gr\xfc\xdfe \xa0\xd7\0"))], END);
  expect(seen(readLotus(file))).toEqual({ A1: 'Grüße ƒŒ' });
  expect(seen(readLotus(file, { encoding: 'windows-1251' }))).toEqual({ A1: 'GrьЯe \xa0Ч' });
  expect(decodeLics(Uint8Array.of(0x41, 0xe9, 0xa5))).toBe('Aé¥');
});

// ---- Works ----

test('Works for DOS says after a cell how it looks', () => {
  const book = readLotus(recordsOf([0x00, (out) => out.u16(0x0404)], [0x5405, (out) => out.u16(1)],
    [0x0d, old(0, 0, GENERAL, (out) => out.u16(100))], [0x5402, (out) => out.u8(0xc1).u8(0x04)], [0x0e, old(1, 0, GENERAL, (out) => out.f64(0.5))], [0x5402, (out) => out.u8(0xa6).u8(0x14)],
    [0x0f, old(2, 0, GENERAL, (out) => out.latin("'\x81ber\0"))], [0x5402, (out) => out.u8(0xa5).u8(0x20)], END));
  expect(seen(book)).toEqual({ A1: [100, 'mmmm d, yyyy'], B1: [0.5, 'hh:mm:ss'], C1: 'über' });
});

test('Works for Windows has styles by number and short numbers', () => {
  const at = (column: number, row: number, style: number, rest: Fill): Fill => (out) => rest(out.u8(column).u8(0).u16(row).u16(style));
  const style = (look: number): Fill => (out) => out.u8(look).zeros(9);
  const book = readLotus(recordsOf([0xff, (out) => out.u16(0x0404)], [0x545a, style(0x05)], [0x545a, style(0x42)], [0x545a, style(0x06)], [0x545a, style(0x43)], [0x545a, style(0x8a)],
    [0x0f, at(0, 0, 0, (out) => out.latin("'Price \x80\0"))], [0x545b, at(1, 0, 1, (out) => out.u32(0x40000000))], [0x545b, at(2, 0, 2, (out) => out.u32((32540 << 2) | 2))],
    [0x0e, at(3, 0, 3, (out) => out.f64(0.25))], [0x0d, at(4, 0, 4, (out) => out.u16(7))], [0x10, at(5, 0, 0, (out) => out.f64(0).zeros(4))], [0x33, at(5, 0, 0, (out) => out.latin('yes\0'))], END));
  expect(seen(book)).toEqual({ A1: "'Price €", B1: [2, '$#,##0.00_);($#,##0.00)'], C1: [32540, 'm/d/yyyy'], D1: [0.25, '0.00%'], E1: [7, '00000'], F1: 'yes' });
});

// ---- version 3 and later ----

const start = (version: number, lastSheet = 0): Fill => (out) => out.u16(version).u16(4).zeros(6).u8(lastSheet).u8(3).u16(0).u16(0).u8(1).u8(2).zeros(8);
const at = (sheet: number, column: number, row: number, rest: Fill): Fill => (out) => rest(out.u16(row).u8(sheet).u8(column));
const long = (out: Writer, high: number, low: number, exponent: number): Writer => out.u32(low).u32(high).u16(exponent);

test('sheets of version 3 with names, widths and formats by row', () => {
  const book = readLotus(recordsOf([0x00, start(0x1000, 9)],
    [0x23, (out) => out.u16(14_000).u8(1).u8(0).latin('Plan\0')], [0x22, (out) => out.u8(1)], [0x06, (out) => out.u8(0).u8(0).u16(0).u8(12)], [0x07, (out) => out.u8(1).u8(0).u16(0).u8(0).u8(20).u8(2).u8(4)], [0x08, (out) => out.u8(1).u8(0).u16(0).u8(3)],
    [0x13, (out) => out.u8(0).u8(0).u16(1).u8(0xff).zeros(3).u8(0xf9).zeros(2).u8(0x80).u8(1).u8(0x90).zeros(3)], [0x13, (out) => out.u8(0).u8(2).u16(2).u8(0).u8(0).u16(1)], [0x13, (out) => out.u8(1).u8(1).u16(0).u8(0x32).zeros(3)],
    [0x16, at(0, 0, 0, (out) => out.latin('^Head\0'))], [0x18, at(0, 0, 1, (out) => out.u16(0xfffe))], [0x18, at(0, 1, 1, (out) => out.u16((250 << 4) | 1))], [0x25, at(0, 2, 1, (out) => out.u32((12345 << 6) | 0x10 | 2))],
    [0x27, at(0, 3, 1, (out) => out.f64(0.1))], [0x17, at(0, 3, 2, (out) => long(out, 0xcccccccc, 0xcccccccd, 0x3ffb))], [0x19, at(1, 0, 0, (out) => long(out, 0xa0000000, 0, 0xc000).u8(3))],
    [0x19, at(1, 1, 0, (out) => long(out, 0xc0000000, 0, 0xffff))], [0x1a, at(1, 1, 0, (out) => out.latin('Yes\0'))], [0x14, at(1, 2, 0, () => 0)], [0x15, at(1, 3, 0, () => 0)], [0x26, at(1, 3, 0, (out) => out.latin('why\r\nso\0'))], END));
  expect(book.sheets.map(({ name, state }) => [name, state])).toEqual([['A', undefined], ['Plan', 'hidden']]);
  expect(seen(book)).toEqual({ A1: ['Head', undefined, 'center'], A2: -1, B2: [1_250_000, 'mm/dd/yy'], C2: [123.45, 'mm/dd/yy'], D2: [0.1, '0E+00'], D3: [0.1, '0E+00'] });
  expect(seen(book, 1)).toEqual({ A1: [-2.5, '0.00%'], B1: ['Yes', '0.00%'], C1: [{ error: '#VALUE!' }, '0.00%'], D1: [{ error: '#N/A' }, '0.00%'] });
  expect(book.sheets[0]!.defaults).toEqual({ columnWidth: 12.7109375 });
  expect(columns(book.sheets[1]!)).toEqual([[0, 1, { width: 20.7109375 }], [2, 1, { width: 4.7109375 }], [3, 1, { hidden: true }]]);
  expect(book.sheets[1]!.comments).toMatchObject([{ cell: 'D1', text: { blocks: [{ content: [{ text: 'why' }] }, { content: [{ text: 'so' }] }] } }]);
});

test('version 98 says by area how cells look, and has other names', () => {
  const deeper = [0x106] as const, back = [0x107] as const, move = (count: number): readonly [number, Fill] => [0x800, (out) => out.u32(count)];
  const book = readLotus(recordsOf([0x00, start(0x1005, 1)], deeper, deeper, move(1), deeper, move(1), move(1), deeper, move(2), [0x801, (out) => out.u8(0x83).zeros(3)], move(3), [0x801, (out) => out.u8(0x80).u8(0).u8(0x6f).u8(0x80)], back, back, move(1), deeper, move(2), deeper, move(1), [0x801, (out) => out.u8(0xb1).zeros(3)], back, back, back,
    [0x295], deeper, move(1), move(1), deeper, move(2), [0x801, (out) => out.u16(0).u16(1).u16(1440).zeros(6)], move(1), [0x801, (out) => out.u16(0).u16(2).u16(0).zeros(6)], back, back, [0x295], back,
    [0x204, (out) => out.zeros(8).u16(5).latin('Data\0').zeros(4)], [0x1b, (out) => out.u16(14_000).u16(1).latin('Other\0')],
    [0x18, at(0, 1, 1, (out) => out.u16(8))], [0x18, at(0, 1, 2, (out) => out.u16(8))], [0x18, at(0, 1, 5, (out) => out.u16(8))], [0x18, at(0, 0, 1, (out) => out.u16(8))], [0x18, at(1, 1, 0, (out) => out.u16(8))], END));
  expect(book.sheets.map(({ name }) => name)).toEqual(['Data', 'Other']);
  expect(seen(book)).toEqual({ A2: 4, B2: [4, '0.000'], B3: [4, 'mm/dd/yy'], B6: 4 });
  expect(seen(book, 1)).toEqual({ B1: [4, '0.0%'] });
  expect([columns(book.sheets[0]!), columns(book.sheets[1]!)]).toEqual([[], [[0, 2, { width: 13.7143 }], [2, 1, { hidden: true }]]]);
});

test('the forms that numbers have', () => {
  expect([0x0000, 0x0007, 0xfffe, 0x0011, 0xfff3, 0x0015, 0x0017, 0x0019, 0x001b, 0x001d, 0x001f].map(small)).toEqual([0, 0, -1, 5000, -500, 0.05, 0.005, 0.0005, 0.00005, 0.0625, 0.015625]);
  expect([(5 << 6) | 3, (5 << 6) | 0x33, 0x20].map(packed)).toEqual([5000, -0.005, 0]);
  const value = (high: number, low: number, top: number): unknown => { const view = new DataView(new ArrayBuffer(10)); view.setUint32(0, low, true); view.setUint32(4, high, true); view.setUint16(8, top, true); return extended(new Reader(new Uint8Array(view.buffer))); };
  expect([value(0x80000000, 0, 0x3fff), value(0xc0000000, 0, 0xc000), value(0, 0, 0x8000), value(0x80000000, 0, 0x3fff - 1070), value(0xd0000000, 0, 0xffff), value(0xc0000000, 0, 0xffff)])
    .toEqual([1, -3, 0, 2 ** -1070, { error: '#N/A' }, { error: '#VALUE!' }]);
  expect([0x00, 0x12, 0x43, 0x70, 0x71, 0x76, 0x7f].map(numberOf)).toEqual(['0', '0.00E+00', '#,##0.000_);(#,##0.000)', undefined, undefined, ';;;', undefined]);
});

test('text in many languages', () => {
  const text = (...bytes: number[]): string => decodeLmbcs(Uint8Array.from(bytes));
  expect(text(0x41, 0x84, 0x01, 0x94, 0x06, 0xa5, 0x02, 0xd6)).toBe('Aäöąα');
  expect(text(0x05, 0xc4, 0x08, 0xfe, 0x14, 0x20, 0xac, 0x14, 0xf6, 0x01)).toBe('Дş€Ā');
  expect(text(0x10, 0x93, 0xfa, 0x10, 0x10, 0xb1, 0x0f, 0x2a, 0x0a, 0x07)).toBe('日ｱ\n\n');
  expect(decodeLmbcs(Uint8Array.of(0x93, 0xfa, 0x41), 0x10)).toBe('日A');
  expect(text(0x10)).toBe('');
});

// ---- strangers' files ----

test('what is no spreadsheet, is locked or ends early', () => {
  for (const data of [new Uint8Array(), Uint8Array.of(0, 0, 2, 0), new Uint8Array(40).fill(7), recordsOf([0x00, (out) => out.u16(0x8007).zeros(24)]), recordsOf([0x00, VERSION])]) expect(() => readLotus(data)).toThrow(expect.objectContaining({ name: 'DocumentError', reason: 'damaged' }));
  expect(() => readLotus(recordsOf([0x00, VERSION], [0x4b, (out) => out.u32(5)], END))).toThrow(expect.objectContaining({ reason: 'unsupported' }));
  expect(() => readLotus(recordsOf([0x00, start(0x1002)], [0x02, (out) => out.zeros(16)], END))).toThrow(expect.objectContaining({ reason: 'unsupported' }));
  const warnings: string[] = [], cut = readLotus(recordsOf([0x00, VERSION], [0x0d, old(0, 0, GENERAL, (out) => out.u16(1))], [0x0e, old(1, 0, GENERAL, (out) => out.u16(1))]), { onWarning: ({ message }) => { warnings.push(message); } });
  expect([seen(cut), warnings]).toEqual([{ A1: 1 }, ['The file ends too early: cells may be missing']]);
});

test('widths of all columns are not made again and again', () => {
  setLimits({ repeated: 1000 });
  onTestFinished(() => { setLimits(LIMITS); });
  const warnings: string[] = [], again = Array.from({ length: 20 }, (): (readonly [number, Fill?])[] => [[0x106], [0x800, (out) => out.u32(256)], [0x106], [0x800, (out) => out.u32(256)], [0x801, (out) => out.u16(0).u16(1).u16(1440).zeros(6)], [0x107], [0x107]]);
  const book = readLotus(recordsOf([0x00, start(0x1005, 255)], [0x295], [0x106], ...again.flat(), END), { onWarning: ({ message }) => { warnings.push(message); } });
  expect(book.sheets.map(({ grid }) => grid.columnInfos.reduce((sum, { count }) => sum + count, 0)).slice(0, 5)).toEqual([256, 256, 256, 232, 0]);
  expect(warnings).toEqual(['The file repeats more than there is room for: something is missing']);
});
