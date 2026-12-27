import { expect, test } from 'vitest';
import { readDbf } from './index.ts';

// A dBASE III table: name, type, length and decimals of each field, and records as text with the sign for deleted ones.
function table(
  fields: readonly (readonly [string, string, number, number?])[],
  records: readonly string[],
  driver = 0x03,
): Uint8Array {
  const start = 33 + fields.length * 32,
    size = 1 + fields.reduce((sum, [, , length]) => sum + length, 0),
    data = new Uint8Array(start + size * records.length + 1).fill(0),
    view = new DataView(data.buffer);
  data.set([3, 124, 1, 31]);
  view.setUint32(4, records.length, true);
  view.setUint16(8, start, true);
  view.setUint16(10, size, true);
  data[29] = driver;
  fields.forEach(([name, type, length, decimals = 0], i) => {
    data.set(
      [...name].map((letter) => letter.charCodeAt(0)),
      32 + i * 32,
    );
    data.set([type.charCodeAt(0)], 43 + i * 32);
    data.set([length, decimals], 48 + i * 32);
  });
  data[start - 1] = 0x0d;
  records.forEach((record, i) =>
    data.set(
      [...record].map((letter) => letter.charCodeAt(0)),
      start + i * size,
    ),
  );
  data[data.length - 1] = 0x1a;
  return data;
}

test('fields are columns, with their names in the first row', () => {
  const { grid } = readDbf(
    table(
      [
        ['NAME', 'C', 6],
        ['PRICE', 'N', 6, 2],
        ['DAY', 'D', 8],
        ['OK', 'L', 1],
      ],
      [' Anna    1.5020240131T', ' Bob         20240201?'],
    ),
  ).sheets[0]!;
  expect([0, 1, 2, 3].map((column) => grid.cell(0, column)?.value)).toEqual(['NAME', 'PRICE', 'DAY', 'OK']);
  expect([0, 1, 2, 3].map((column) => grid.cell(1, column)?.value)).toEqual(['Anna', 1.5, 45322, true]);
  expect(grid.cell(1, 1)?.format?.number).toBe('0.00');
  expect([0, 1, 2, 3].map((column) => grid.cell(2, column)?.value)).toEqual(['Bob', undefined, 45323, undefined]);
});

test('deleted records are left out', () => {
  expect(readDbf(table([['A', 'C', 1]], [' x', '*y', ' z'])).sheets[0]!.grid.used?.bottom).toBe(2);
});

test('the driver says the code page', () => {
  expect(readDbf(table([['A', 'C', 1]], [' \xe9'], 0xc9)).sheets[0]!.grid.cell(1, 0)?.value).toBe('й');
});

test('FoxPro timestamps and date fields agree on either side of Excel’s fictitious leap day', () => {
  const data = table([['WHEN', 'T', 8], ['DAY', 'D', 8]], ['         19000228', '         19000301']);
  const view = new DataView(data.buffer), start = view.getUint16(8, true);
  for (let row = 0; row < 2; row++) {
    view.setInt32(start + 1 + row * 17, 2415079 + row, true);
    view.setInt32(start + 5 + row * 17, 43_200_000, true);
  }
  const { grid } = readDbf(data).sheets[0]!;
  expect([1, 2].map((row) => [grid.cell(row, 0)?.value, grid.cell(row, 1)?.value])).toEqual([[59.5, 59], [61.5, 61]]);
});

test('a field that does not fit in a record cannot read into the next one', () => {
  const data = table([['A', 'C', 1]], [' x', ' y']);
  data[48] = 3;
  expect(() => readDbf(data)).toThrow('record');
});
