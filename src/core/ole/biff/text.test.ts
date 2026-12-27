// Text that goes on in the next record.
import { expect, test } from 'vitest';
import { Reader, Writer } from './bytes.ts';
import { readCharacters } from './text.ts';

const read = (count: number, at: number, breaks: readonly number[], ...bytes: readonly number[]): string =>
  readCharacters(new Reader(Uint8Array.of(...bytes), at, bytes.length, breaks), count, 0);

test('text that is cut in two goes on with flags of its own, which can say another width', () => {
  expect(read(3, 0, [2], 0x41, 0x42, 1, 0x43, 0)).toBe('ABC');
});

test('Excel can end a String or Continue between the two halves of an emoji', () => {
  const text = '😀'.repeat(200);
  const data = new Writer().utf16(text.slice(0, 101)).u8(1).utf16(text.slice(101, 251)).u8(1).utf16(text.slice(251)).done;
  const reader = new Reader(data, 0, data.length, [202, 503]);
  expect(readCharacters(reader, text.length, 1)).toBe(text);
  expect(reader.left).toBe(0);
});

test('so does text of which only the length was in the record before', () => {
  expect(read(2, 1, [1], 0xff, 0, 0x41, 0x42)).toBe('AB');
  expect(read(1, 1, [1], 0xff, 1, 0x59, 0x01)).toBe('ř');
  expect(read(0, 1, [1], 0xff, 7)).toBe('');                  // the next one begins there
});
