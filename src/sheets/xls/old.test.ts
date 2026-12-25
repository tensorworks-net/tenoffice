// Files of the versions before Excel 97.
import { expect, test } from 'vitest';
import { plainText } from '../../core/text/text.ts';
import type { Sheet, Workbook } from '../model.ts';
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

test('Excel 95: a long note goes on in more records, which have no place', async () => {
  const note = (row: number, column: number, length: number, text: string): TestRecord =>
    [0x1c, (out) => out.u16(row).u16(column).u16(length).latin(text)];
  const { sheets: [sheet] } = await five(note(1, 1, 10, 'first'), note(0xffff, 0, 5, ' more'), note(4, 0, 3, 'two'));
  expect(sheet!.comments!.map(({ cell, text }) => [cell, plainText(text)])).toEqual([['B2', 'first more'], ['A5', 'two']]);
});
