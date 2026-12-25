import { expect, test } from 'vitest';
import { bytes, concat } from '../package/bytes.ts';
import { readEots, writeEot } from './eot.ts';
import { unwrapFont, writeSfnt } from './sfnt.ts';

// As much of a font as the header is made from. `letters` tell one from another.
const font = (weight: number, isItalic: boolean, letters: string): Uint8Array<ArrayBuffer> => {
  const os2 = new Uint8Array(96), view = new DataView(os2.buffer);
  view.setUint16(4, weight);
  view.setUint16(62, isItalic ? 1 : 0);
  return writeSfnt(new Map([['OS/2', os2], ['head', new Uint8Array(54)], ['name', new Uint8Array(6)], ['glyf', new TextEncoder().encode(letters)]]));
};

test('the faces of a family one after the other', () => {
  const faces = [font(400, false, 'plain'), font(700, false, 'bold'), font(400, true, 'slanted')], file = concat(faces.map(writeEot));
  expect([...readEots(file)]).toEqual(faces.map((data, i) => ({ bold: i === 1, italic: i === 2, data })));
  expect(unwrapFont(writeEot(faces[0]!))).toEqual(faces[0]);
});

test('what comes after the last font is left', () => {
  const file = writeEot(font(400, false, 'plain'));
  expect([...readEots(concat([file, bytes('u4', 1, 2, 3)]))]).toHaveLength(1);
  expect([...readEots(file.subarray(0, 100))]).toEqual([]);
  expect([...readEots(new Uint8Array())]).toEqual([]);
});
