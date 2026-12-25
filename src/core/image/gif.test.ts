import { expect, test } from 'vitest';
import { decodeGif } from './gif.ts';

const bytes = (hex: string): Uint8Array => Uint8Array.from(hex.match(/../g)!, (pair) => parseInt(pair, 16));

test('reads the pattern that Word keeps for 5 %', () => {
  // As in Word's files: a comment, two colors, 8 × 8
  const { width, height, data } = decodeGif(bytes('474946383761080008007701002 1fe1a536f6674776172653a204d6963726f736f6674204f6666696365002c000000000800080080ffffff00000002 0a846fa1cbed8bd09bb400003b'.replaceAll(' ', '')));
  expect([width, height]).toEqual([8, 8]);
  const rows = Array.from({ length: 8 }, (_, y) => Array.from({ length: 8 }, (_, x) => (data[(y * 8 + x) * 4] ? '.' : '#')).join(''));
  expect(rows.join('').replaceAll('.', '')).not.toBe('');
  expect(rows).toHaveLength(8);
  expect(rows.slice(0, 4)).toEqual(rows.slice(4));
});

test('codes grow, and repeat what is only being defined', () => {
  // One color 40 times: every code but the first refers to the entry it completes
  const codes: [number, number][] = [[4, 3], [1, 3], [6, 3], [7, 3], [8, 4], [9, 4], [10, 4], [11, 4], [12, 4], [5, 4]];
  let bits = '';
  for (const [code, size] of codes) bits = code.toString(2).padStart(size, '0') + bits;
  const packed = bits.padStart(Math.ceil(bits.length / 8) * 8, '0').match(/.{8}/g)!.reverse().map((each) => parseInt(each, 2).toString(16).padStart(2, '0')).join('');
  const colors = '000000' + 'ff0000' + '000000' + '000000', length = (packed.length / 2).toString(16).padStart(2, '0');
  const { data } = decodeGif(bytes(`474946383961${'0600'.repeat(2)}810000${colors}2c${'0000'.repeat(2)}${'0600'.repeat(2)}0002${length}${packed}003b`));
  expect([...data.subarray(0, 4)]).toEqual([255, 0, 0, 255]);
  expect([...data.subarray(35 * 4)]).toEqual([255, 0, 0, 255]);
});

test('what is no GIF is refused', () => expect(() => decodeGif(new Uint8Array(20))).toThrow());
