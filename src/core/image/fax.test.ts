import { expect, test } from 'vitest';
import { decodeFax } from './fax.ts';

const bytes = (...codes: string[]): Uint8Array => Uint8Array.from(codes.join('').match(/.{1,8}/g) ?? [], (byte) => parseInt(byte.padEnd(8, '0'), 2));
const rows = (data: Uint8Array, columns: number): string[] => {
  const stride = (columns + 7) >> 3;
  return Array.from({ length: data.length / stride }, (_, y) => Array.from({ length: columns }, (_, x) => ((data[y * stride + (x >> 3)]! >> (7 - (x & 7))) & 1 ? '#' : '.')).join(''));
};
const W3 = '1000', B2 = '11', W4 = '1011', W0 = '00110101', B4 = '011', W5 = '1100', MARK = '000000000001';

test('runs of white and black, each row from a new byte on', () => {
  const data = Uint8Array.of(...bytes(W3, B2, W4), ...bytes(W0, B4, W5));
  expect(rows(decodeFax(data, { columns: 9, rows: 2, scheme: 'rows' }), 9)).toEqual(['...##....', '####.....']);
});

test('long runs are given as a multiple of 64 and the rest', () => {
  const [found] = rows(decodeFax(bytes('11011', W3, '0000001111', '11', '0111'), { columns: 135, rows: 1, scheme: 'rows' }), 135);
  expect(found).toBe('.'.repeat(67) + '#'.repeat(66) + '..');
});

test('rows after marks, of which the last few in a row are the end', () => {
  const data = bytes(MARK, W3, B2, W4, '0000', MARK, W0, B4, W5, MARK, MARK, MARK, W3, B2, W4);
  expect(rows(decodeFax(data, { columns: 9, rows: 3, scheme: 'g3' }), 9)).toEqual(['...##....', '####.....', '.........']);
});

test('rows by how they differ from the one above', () => {
  const HORIZONTAL = '001', PASS = '0001', V0 = '1', RIGHT = '011';
  const data = bytes(HORIZONTAL, W3, B2, V0, RIGHT, V0, V0, PASS, V0);
  expect(rows(decodeFax(data, { columns: 9, rows: 3, scheme: 'g4' }), 9)).toEqual(['...##....', '....#....', '.........']);
});

test('damage ends it, and what is missing is white', () => {
  expect(rows(decodeFax(Uint8Array.of(0, 0, 0, 0), { columns: 8, rows: 2, scheme: 'g4' }), 8)).toEqual(['........', '........']);
  expect(rows(decodeFax(new Uint8Array(1000), { columns: 8, rows: 2, scheme: 'g3-mixed' }), 8)).toEqual(['........', '........']);
});
