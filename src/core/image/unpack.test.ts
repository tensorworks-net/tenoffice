import { expect, test } from 'vitest';
import { lzw, packBits } from './unpack.ts';

test('copies and repeated bytes', () => {
  expect([...packBits(Uint8Array.of(1, 7, 8, 0x80, 0xfe, 5), 6)]).toEqual([7, 8, 5, 5, 5, 0]);
  expect([...packBits(Uint8Array.of(0xff, 1, 2, 0, 3, 4), 6, 2)]).toEqual([1, 2, 1, 2, 3, 4]);
  expect([...packBits(Uint8Array.of(0x81, 5), 3)]).toEqual([5, 5, 5]); // more than there is room for
});

// Codes of 9 bits, the highest first.
function codes(...values: number[]): Uint8Array {
  const bits = values.map((value) => value.toString(2).padStart(9, '0')).join('');
  return Uint8Array.from(bits.match(/.{1,8}/g)!, (byte) => parseInt(byte.padEnd(8, '0'), 2));
}

test('strings that came before, also the one that is only just coming', () => {
  expect([...lzw(codes(256, 7, 8, 258, 260, 257), 7)]).toEqual([7, 8, 7, 8, 7, 8, 7]);
});

test('codes that mean nothing yet end it', () => {
  expect([...lzw(codes(256, 7, 300, 8), 3)]).toEqual([7, 0, 0]);
});
