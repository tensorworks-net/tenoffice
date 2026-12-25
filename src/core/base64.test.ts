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
