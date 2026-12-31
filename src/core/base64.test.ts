import { expect, test } from 'vitest';
import { fromBase64, toBase64 } from './base64.ts';

test('bytes come back from base64 as they were', () => {
  const data = Uint8Array.from({ length: 100_001 }, (_, i) => (i * 31) & 255);
  expect(fromBase64(toBase64(data))).toEqual(data);
  expect(toBase64(data)).toBe(Buffer.from(data).toString('base64'));
});

test('white space in base64 is passed over, and nonsense gives nothing', () => {
  expect([...fromBase64(' AQ\n ID ')]).toEqual([1, 2, 3]);
  expect(fromBase64('*')).toHaveLength(0);
});

test('subviews end at their own last byte, including partial triples after a full chunk', () => {
  const bytes = Uint8Array.from({ length: 100_000 }, (_, i) => (i * 73) & 255);
  for (const size of [0, 1, 2, 3, 4, 49_151, 49_152, 49_153, 49_154, 98_305]) {
    const part = bytes.subarray(7, 7 + size), expected = Buffer.from(part).toString('base64');
    expect(toBase64(part)).toBe(expected);
    expect(Buffer.compare(part, fromBase64(expected.replace(/.{73}/g, '$& \r\n\t')))).toBe(0);
  }
});

test('unpadded data is accepted, misplaced padding and invalid letters are rejected', () => {
  expect([...fromBase64(' Zg\t')]).toEqual([102]);
  expect([...fromBase64('Z m\n8')]).toEqual([102, 111]);
  for (const text of ['A', 'AA=', 'A=AA', 'AA==A', 'AA-/', 'A\u0100AA']) expect(fromBase64(text)).toHaveLength(0);
});
