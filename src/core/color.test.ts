import { expect, test } from 'vitest';
import { resolveColor, toHex, type Color, type ColorContext } from './color.ts';

const hex = (color: Color, context?: ColorContext): string => toHex(resolveColor(color, context));

test('tint and shade mix amounts of light, as in the examples of the standard', () => {
  expect(hex({ rgb: '00FF00', changes: [['shade', 0.5]] })).toBe('00BC00');
  expect(hex({ rgb: '00FF00', changes: [['tint', 0.5]] })).toBe('BCFFBC');
});

test('luminance changes work on HSL', () => {
  expect(hex({ rgb: '4472C4', changes: [['lumMod', 0.75]] })).toBe('2F5597');
  expect(hex({ rgb: '4472C4', changes: [['lumMod', 0.4], ['lumOff', 0.6]] })).toBe('B4C7E7');
  expect(hex({ rgb: '808080', changes: [['lumOff', 0.9]] })).toBe('FFFFFF');
});

test('more saturation than there is goes on beyond the full, and only the channels end', () => { // as Office saves these colors of its themes
  const of = (rgb: string, by: 'tint' | 'shade', amount: number, satMod: number): string => hex({ rgb, changes: [[by, amount], ['satMod', satMod]] });
  expect([of('4F81BD', 'tint', 0.5, 3), of('4F81BD', 'tint', 0.37, 3), of('4F81BD', 'tint', 0.15, 3.5)]).toEqual(['A3C4FF', 'BFD5FF', 'E5EEFF']);
  expect([of('4F81BD', 'shade', 0.51, 1.3), of('4F81BD', 'shade', 0.94, 1.35), of('04617B', 'shade', 0.15, 3)]).toEqual(['2C5D98', '3A7CCB', '003C60']);
  expect(hex({ rgb: '4472C4', changes: [['satMod', 1e15], ['satMod', 1e6], ['lumMod', 1]] })).toBe('0000FF');
});

test("Excel's and Word's shades are their own", () => {
  expect(hex({ rgb: '4472C4', changes: [['tintShade', 0.6]] })).toBe('B4C6E7');
  expect(hex({ rgb: '4472C4', changes: [['tintShade', -0.25]] })).toBe('305496');
  expect(hex({ rgb: '4472C4', changes: [['themeTint', 0.4]] })).toBe('B4C6E7');
  expect(hex({ rgb: '4472C4', changes: [['themeShade', 0xbf / 255]] })).toBe('2F5496');
});

test('a tint that says no change leaves the color', () => {
  expect(hex({ rgb: '4473C5', changes: [['tintShade', 0], ['themeTint', 1], ['themeShade', 1]] })).toBe('4473C5');
});

test('theme colors go through the color map', () => {
  const theme = { dk1: { rgb: '111111' }, lt1: { system: 'window', rgb: 'EEEEEE' }, dk2: { rgb: '222222' }, lt2: { rgb: 'DDDDDD' } } as unknown as NonNullable<ColorContext['theme']>;
  expect(hex({ theme: 'bg1' }, { theme })).toBe('EEEEEE');
  expect(hex({ theme: 'bg1' }, { theme, map: { bg1: 'dk2' } })).toBe('222222');
  expect(hex({ theme: 'phClr' }, { placeholder: [1, 2, 3, 1] })).toBe('010203');
});

test('names, palettes and the application’s own choice', () => {
  expect(hex({ preset: 'cornflowerBlue' })).toBe('6495ED');
  expect(hex({ preset: 'dkSlateGray' })).toBe('2F4F4F');
  expect(hex({ preset: 'medVioletRed' })).toBe('C71585');
  expect(hex({ indexed: 10 })).toBe('FF0000');
  expect(hex({ indexed: 10 }, { palette: Array(56).fill('123456') })).toBe('123456');
  expect(hex({ auto: true }, { auto: [255, 0, 0, 1] })).toBe('FF0000');
});

test('alpha', () => {
  expect(resolveColor({ rgb: '000000', changes: [['alpha', 0.5], ['alphaMod', 0.5]] })[3]).toBe(0.25);
});
