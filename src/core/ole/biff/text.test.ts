// Text that goes on in the next record.
import { expect, test } from 'vitest';
import { Reader } from './bytes.ts';
import { readCharacters } from './text.ts';

const read = (count: number, at: number, breaks: readonly number[], ...bytes: readonly number[]): string =>
  readCharacters(new Reader(Uint8Array.of(...bytes), at, bytes.length, breaks), count, 0);

test('text that is cut in two goes on with flags of its own, which can say another width', () => {
  expect(read(3, 0, [2], 0x41, 0x42, 1, 0x43, 0)).toBe('ABC');
});

test('so does text of which only the length was in the record before', () => {
  expect(read(2, 1, [1], 0xff, 0, 0x41, 0x42)).toBe('AB');
  expect(read(1, 1, [1], 0xff, 1, 0x59, 0x01)).toBe('ř');
  expect(read(0, 1, [1], 0xff, 7)).toBe('');                  // the next one begins there
});
