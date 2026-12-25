// Controls as Excel 95 writes them, from behind the frame of the object.
import { expect, test } from 'vitest';
import { Reader } from '../../../core/ole/biff/bytes.ts';
import { parseXml } from '../../../core/package/xml.ts';
import { KIND } from './objects.ts';
import { readOldControl } from './old-controls.ts';

const read = (kind: number, hex: string, name = '') => {
  const reader = new Reader(Uint8Array.from(hex.match(/\S\S/g)!, (byte) => Number.parseInt(byte, 16)));
  const formula = (tokens: Reader, size: number): string => [...tokens.bytes(size)].map((byte) => byte.toString(16)).join(' ');
  const { control, ...rest } = readOldControl(kind, reader, formula, (from, count) => from.latin(count), () => name)!;
  const { objectType, lockText, ...settings } = parseXml(control).attributes;
  return { ...rest, settings, left: reader.left };
};
const TEXT = '1c cc fe 00 10 00 30 cc fe 00 22 02', NOTHING = '00 00 00 00 00 00';

test('a check box, linked to a cell', () => {
  expect(read(KIND.checkBox, `${TEXT} ${NOTHING} ${NOTHING} ${NOTHING} 01 00 00 00
    0a 00 04 00 d0 cb fe 00 24 13 00 02 03 00 59 65 73 00 02 00 00 00 00 00 01 00`, 'Box')).toEqual({
    name: 'Box', text: 'Yes', settings: { checked: 'Mixed', fmlaLink: '24 13 0 2', noThreeD: '1' }, left: 0,
  });
});

test('an option, the first of its group', () => {
  expect(read(KIND.radio, `${TEXT} ${NOTHING} ${NOTHING} ${NOTHING} 00 00 ${NOTHING} ${NOTHING}
    00 00 00 00 02 00 4e 6f 01 00 00 00 00 00 00 00 25 00 01 00`))
    .toEqual({ text: 'No', settings: { checked: 'Checked', firstButton: '1' }, left: 0 });
});

test('a list, and what is chosen in it', () => {
  expect(read(KIND.list, `00 00 00 00 00 00 00 00 03 00 01 00 02 00 00 00 10 00 01 00
    ${NOTHING} ${NOTHING} ${NOTHING} 1c 00 00 00 00 00 00 00 00 00 08 00 02 00 00 00 00 00 25 01
    03 00 02 00 18 00 00 00 01 00 01`))
    .toEqual({ settings: { dx: '16', fmlaRange: '25 1', sel: '2', noThreeD: '1', seltype: 'multi', multiSel: '1, 3' }, left: 0 });
});

test('other kinds are not read here', () => {
  expect(readOldControl(KIND.oval, new Reader(new Uint8Array()), () => '', () => '', () => '')).toBeUndefined();
});
