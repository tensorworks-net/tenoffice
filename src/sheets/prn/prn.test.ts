import { expect, test } from 'vitest';
import { seen } from '../lotus/testing.ts';
import { readPrn } from './index.ts';

test('columns that stand below each other, with a title above them', () => {
  const book = readPrn(`Quarterly sales of the northern region, 2024

Region       Units   Price       Total
North           12   $4.50      $54.00
South        1,200   $4.50   $5,400.00
East Side        7  $10.00      $70.00
Total        1,219           $5,524.00
\x1a`);
  const money = '$#,##0.00_);[Red]($#,##0.00)';
  expect(seen(book)).toEqual({
    A1: 'Quarterly sales of the northern region, 2024', A3: 'Region', B3: 'Units', C3: 'Price', D3: 'Total', A4: 'North', B4: 12, C4: [4.5, money], D4: [54, money],
    A5: 'South', B5: [1200, '#,##0'], C5: [4.5, money], D5: [5400, money], A6: 'East Side', B6: 7, C6: [10, money], D6: [70, money], A7: 'Total', B7: [1219, '#,##0'], D7: [5524, money],
  });
  expect([...book.sheets[0]!.grid.columnInfos].map(({ info }) => info.width)).toEqual([13.7109375, 7.7109375, 9.7109375]);
});

test('a gap of one space is a column in many lines, and chance in a few', () => {
  const table = (rows: readonly string[]): unknown => seen(readPrn(rows.join('\r\n')));
  expect(table(['ab 1', 'cd 2', 'ef 3', 'gh 4', 'ij 5'])).toMatchObject({ A1: 'ab', B5: 5 });
  expect(table(['It was a dark and stormy night', 'Call me Ishmael. Some years ago', 'The quick brown fox jumps over'])).toMatchObject({ A1: 'It was a dark and stormy night', A3: 'The quick brown fox jumps over' });
});

test('delimiters after all', () => {
  expect(seen(readPrn('a,b\n1,"x, y"\n'))).toEqual({ A1: 'a', B1: 'b', A2: 1, B2: 'x, y' });
  expect(seen(readPrn('a\tb\n1\t2\n'))).toEqual({ A1: 'a', B1: 'b', A2: 1, B2: 2 });
});

test('nothing, one line, and an encoding that is said', () => {
  expect(seen(readPrn(''))).toEqual({});
  expect(seen(readPrn('\n one line only \n'))).toEqual({ A2: 'one line only' });
  expect(seen(readPrn(Uint8Array.of(0xc0, 0xe1), { encoding: 'windows-1251', name: 'Лист' }))).toEqual({ A1: 'Аб' });
});
