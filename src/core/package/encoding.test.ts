import { expect, test } from 'vitest';
import { decodeFile } from './encoding.ts';

const bytes = (hex: string): Uint8Array => Uint8Array.from(hex.match(/../g)!, (pair) => Number.parseInt(pair, 16));
const latin = (text: string): Uint8Array => Uint8Array.from(text, (character) => character.charCodeAt(0));

test('byte order marks', () => {
  expect(decodeFile(bytes('efbbbf61'))).toEqual({ text: 'a', encoding: 'utf-8', certain: true });
  expect(decodeFile(bytes('fffe6100'))).toEqual({ text: 'a', encoding: 'utf-16le', certain: true });
  expect(decodeFile(bytes('feff0061'))).toEqual({ text: 'a', encoding: 'utf-16be', certain: true });
});

test('UTF-16 without a mark', () => {
  expect(decodeFile(latin('h\0e\0l\0l\0o\0'))).toMatchObject({ text: 'hello', encoding: 'utf-16le' });
});

test('UTF-8 is recognized by being valid', () => {
  expect(decodeFile(new TextEncoder().encode('naïve €'))).toEqual({ text: 'naïve €', encoding: 'utf-8', certain: true });
  expect(decodeFile(latin('plain'))).toEqual({ text: 'plain', encoding: 'utf-8', certain: false });
});

test('old encodings are guessed from what makes words', () => {
  expect(decodeFile(latin('Un caf\xe9 tr\xe8s cher \x96 5\xa0\x80'))).toMatchObject({ text: 'Un café très cher – 5\u00a0€', encoding: 'windows-1252' });
  expect(decodeFile(bytes('cff0e8e2e5f22c20ece8f021'))).toMatchObject({ text: 'Привет, мир!', encoding: 'windows-1251' });
  expect(decodeFile(bytes('82b182f182c982bf82cd90a28a45'))).toMatchObject({ text: 'こんにちは世界', encoding: 'shift_jis' });
  expect(decodeFile(bytes('c4e3bac3cac0bde7a3ac'))).toMatchObject({ text: '你好世界，', encoding: 'gbk' });
  expect(decodeFile(bytes('b0a1b3aabbe7bfeb'))).toMatchObject({ encoding: 'euc-kr' });
});
