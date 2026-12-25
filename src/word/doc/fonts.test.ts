import { expect, it } from 'vitest';
import { fontDecoder, type Font } from './fonts.ts';

const font = (name: string, charset: number): Font => ({ name, charset, info: {} });
const units = (...codes: number[]): string => String.fromCharCode(...codes);

it('decodes the bytes of old text by the number of the font, for two can have the same name', () => {
  const decode = fontDecoder([font('Roboto', 204), font('Roboto', 0)], false);
  expect(decode(units(0xd7, 0xe5), 0, undefined)).toBe('Че');
  expect(decode(units(0xd7, 0xe5), 1, undefined)).toBe('×å');
});
it('takes the font of the style if the text has none', () => {
  expect(fontDecoder([font('Arial', 0), font('Arial Cyr', 204)], false)(units(0xc4), undefined, 'Arial Cyr')).toBe('Д');
});
it('decodes East Asian characters of two bytes, and Western ones between them', () => {
  const decode = fontDecoder([font('Times New Roman', 0), font('SimSun', 134)], true);
  expect(decode(units(0xb4b4, 0xbda8, 0x1093, 0x41, 0x1094), 1, undefined)).toBe('创建“A”');
  expect(decode(units(0xb4b4), 0, undefined)).toBe('创');
});
