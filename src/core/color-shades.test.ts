import { expect, test } from 'vitest';
import { excelTint, wordShade, wordTint } from './color-shades.ts';
import { parseRgb, toHex } from './color.ts';

type Change = typeof excelTint;
const shades = (change: Change, rgb: string, amounts: readonly number[]): string =>
  amounts.map((amount) => { const [red, green, blue] = parseRgb(rgb); return toHex([...change([red, green, blue], amount), 1]); }).join(' ');

// The five shades below each color in the gallery, with the numbers that are in files.
const excel = (rgb: string): string => shades(excelTint, rgb, [0.79998168889431442, 0.59999389629810485, 0.39997558519241921, -0.249977111117893, -0.499984740745262]);
const word = (rgb: string): string => `${shades(wordTint, rgb, [0x33 / 255, 0x66 / 255, 0x99 / 255])} ${shades(wordShade, rgb, [0xbf / 255, 0x7f / 255])}`;

test("Excel's shades of its theme since 2013", () => {
  expect(excel('4472C4')).toBe('D9E1F2 B4C6E7 8EA9DB 305496 203764');
  expect(excel('ED7D31')).toBe('FCE4D6 F8CBAD F4B084 C65911 833C0C');
  expect(excel('A5A5A5')).toBe('EDEDED DBDBDB C9C9C9 7B7B7B 525252');
  expect(excel('FFC000')).toBe('FFF2CC FFE699 FFD966 BF8F00 806000');
  expect(excel('5B9BD5')).toBe('DDEBF7 BDD7EE 9BC2E6 2F75B5 1F4E78');
  expect(excel('70AD47')).toBe('E2EFDA C6E0B4 A9D08E 548235 375623');
});

test('and of the one before', () => {
  expect(excel('4F81BD')).toBe('DCE6F1 B8CCE4 95B3D7 366092 244062');
  expect(excel('C0504D')).toBe('F2DCDB E6B8B7 DA9694 963634 632523');
  expect(excel('1F497D')).toBe('C5D9F1 8DB4E2 538DD5 16365C 0F243E');
});

test('a tint that is written round is the same in Excel', () => {
  expect(shades(excelTint, '5B9BD5', [0.8, 0.6, 0.4, -0.25, -0.5])).toBe(excel('5B9BD5'));
});

test('white and black become gray', () => {
  expect(shades(excelTint, 'FFFFFF', [-0.0499893185216834, -0.14999847407452621, -0.249977111117893, -0.34998626667073579, -0.499984740745262])).toBe('F2F2F2 D9D9D9 BFBFBF A6A6A6 808080');
  expect(shades(excelTint, '000000', [0.499984740745262, 0.34998626667073579, 0.249977111117893, 0.14999847407452621, 0.0499893185216834])).toBe('808080 595959 404040 262626 0D0D0D');
  expect(shades(wordShade, 'FFFFFF', [0xf2 / 255, 0xd9 / 255, 0xbf / 255, 0xa6 / 255, 0x80 / 255])).toBe('F2F2F2 D9D9D9 BFBFBF A6A6A6 808080');
  expect(shades(wordTint, '000000', [0x80 / 255, 0xa6 / 255, 0xbf / 255, 0xd9 / 255])).toBe('7F7F7F 595959 404040 262626');
});

test('Word cuts off where Excel goes to the nearest', () => { // as it writes them beside w:themeTint and w:themeShade
  expect(word('4472C4')).toBe('D9E2F3 B4C6E7 8EAADB 2F5496 1F3763');
  expect(word('ED7D31')).toBe('FBE4D5 F7CAAC F4B083 C45911 823B0B');
  expect(word('5B9BD5')).toBe('DEEAF6 BDD6EE 9CC2E5 2E74B5 1F4D78');
  expect(word('70AD47')).toBe('E2EFD9 C5E0B3 A8D08D 538135 375623');
  expect(word('4F81BD')).toBe('DBE5F1 B8CCE4 95B3D7 365F91 243F60');
  expect(word('C0504D')).toBe('F2DBDB E5B8B7 D99594 943634 622423');
  expect(word('F79646')).toBe('FDE9D9 FBD4B4 FABF8F E36C0A 974706');
});

test('whatever a file says, a color comes out', () => {
  for (const change of [excelTint, wordTint, wordShade]) for (const amount of [-7, -1, 0, 1, 7])
    for (const rgb of ['000000', 'FFFFFF', '4472C4', 'FF0000']) for (const channel of change([...parseRgb(rgb).slice(0, 3)] as unknown as Parameters<Change>[0], amount)) expect(channel >= 0 && channel <= 255 && Number.isInteger(channel)).toBe(true);
});
