import { expect, test } from 'vitest';
import { MAX_ROWS } from './grid.ts';
import {
  areaName, cellName, columnIndex, columnName, parseArea, parseCell, parseRange, parseRanges, prefixName, r1c1Name, rangeName, rangeOf,
  scanPrefix, scanR1C1,
} from './refs.ts';

test('columns by name and back', () => {
  for (const index of [0, 25, 26, 701, 702, 16_383]) expect(columnIndex(columnName(index))).toBe(index);
  expect([columnName(0), columnName(26), columnName(16_383)]).toEqual(['A', 'AA', 'XFD']);
  expect([columnIndex('xfe'), columnIndex('a')]).toEqual([-1, 0]);
});

test('cells and ranges', () => {
  expect(cellName(8, 27)).toBe('AB9');
  expect(parseCell('$AB$9')).toEqual({ row: 8, column: 27 });
  expect(parseCell('A1:B2')).toBeUndefined();
  expect(parseRange('C9:B2')).toEqual({ top: 1, left: 1, bottom: 8, right: 2 });
  expect(parseRange('B:C')).toEqual({ top: 0, left: 1, bottom: MAX_ROWS - 1, right: 2 });
  expect(parseRanges('A1 B2:C3').map(rangeName)).toEqual(['A1', 'B2:C3']);
  expect(['B:C', '2:9', 'B2', 'B2:C9'].map((text) => rangeName(parseRange(text)!))).toEqual(['B:C', '2:9', 'B2', 'B2:C9']);
});

test('plain cells, ranges and the full parser agree at sheet edges and for malformed addresses', () => {
  for (const text of ['A1', 'a1:B2', 'AB013:xFd1048576', 'XFD1048576:A0000001', 'AA0', 'A0:B2', 'A1:XFE1',
    'XYZ1:A2', 'A1:C1048577', 'B1:C00000003', 'AA11AA', 'A1:B2:C3', '1:2', 'A:B', '$A1:$C3', 'Page!a1:a3',
    'A1:A1', 'XFD1048576', 'XFE1', 'B1048577', 'A0000001', 'A00000001', '$xFd$1048576', '$a1', 'a$1', '$$A1',
    'A$$7', 'A$1$', '$A$1:$B$2', '$B$1:$$C$2', 'Page!$C$9', "'Jan:Mar'!A4", '[1]Data!D5', '', '$']) {
    const area = parseArea(text);
    expect(parseRange(text), text).toEqual(area && rangeOf(area));
    expect(parseCell(text), text).toEqual(area && !area.to ? { row: area.from.row, column: area.from.column } : undefined);
  }
});

test.each([
  '$A1', 'A$1:$B2', '$A:B', '1:$2', 'Sheet1!A1', '!$A$1:B2',
  "'My sheet'!A1",
  "'It''s'!$A$1:B2",
  'Jan:Dec!A1',
  "'Jan 1:Dec 1'!A1",
  '[1]Sheet1!A1',
  "'[1]My sheet'!A:A",
  "'C:\\my files\\[Book 1.xlsx]Sheet1'!A1",
  "'2024'!A1",
  "'A1'!A1",
  "'RC'!A1",
  'Über_1!A1',
])('%s is written as it was read', (text) => {
  expect(areaName(parseArea(text)!)).toBe(text);
});

// Asked of Excel 2021 with one sheet of each name. It has none around XFE1, and none around 'Sheet.1', which are as good with them.
test('names of sheets that Excel puts into quotes', () => {
  for (const name of ['A1', 'C3PO', 'R2D2', 'R1C1x', 'RC1x', 'C1_x', 'RC', 'c', 'TRUE', 'Rev.C', 'Q1.2024', 'C.', 'a.b.c', '1a', 'a-b', "it's"]) {
    expect(prefixName({ sheet: name })).toBe(`'${name.replace("'", "''")}'!`);
  }
  for (const name of ['ABCD1', 'a1b', 'A1_x', 'RCx', 'R_1', 'C_1', '_a', 'ünï', '日本', 'x²']) expect(prefixName({ sheet: name })).toBe(`${name}!`);
});

test('sheets are told apart from books', () => {
  expect(scanPrefix("'C:\\x\\[b.xlsx]S 1:S 2'!A1", 0)?.sheet).toEqual({ book: 'C:\\x\\b.xlsx', sheet: 'S 1', last: 'S 2' });
  expect(scanPrefix('2024!A1', 0)?.sheet).toEqual({ sheet: '2024' });
  expect(prefixName({ book: '1' })).toBe('[1]!');
});

test('R1C1 counts from a cell, and goes around the edge', () => {
  const origin = { row: 4, column: 1 };
  const read = (text: string) => scanR1C1(text, 0, origin)?.area;
  expect(areaName(read('R[-1]C')!)).toBe('B4');
  expect(areaName(read('R1C1:RC[2]')!)).toBe('$A$1:D5');
  expect(areaName(read('C1:C')!)).toBe('$A:B');
  expect(areaName(read('R[-5]C')!)).toBe(`B${MAX_ROWS}`);
  for (const text of ['R[-1]C', 'R1C1:RC[2]', 'C1:C', 'R', 'R2:R[3]', 'RC']) expect(r1c1Name(read(text)!, origin)).toBe(text);
});
