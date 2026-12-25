import { expect, it } from 'vitest';
import { fontDecoder, readFonts, writeFonts, type Font } from './fonts.ts';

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
it('reads names that are still bytes, in the character set of the font', () => {
  const korean = units(0xb9, 0xd9, 0xc5, 0xc1, 0xc3, 0xbc), names = [korean, 'Gulim', '바탕', 'Café'];
  const fonts = Object.fromEntries(names.map((name, i) => [name, { charset: i < 3 ? '81' : '00' }]));
  expect(readFonts(writeFonts(names, fonts)).map(({ name }) => name)).toEqual(['바탕체', 'Gulim', '바탕', 'Café']);
});
it('keeps which languages a font has', () => {
  const info = { charset: 'CC', family: 'swiss', pitch: 'variable', panose: '020B0604020202020204', extra: '<w:sig w:usb0="E0002AFF" w:usb1="C0007843" w:usb2="00000009" w:usb3="00000000" w:csb0="000001FF" w:csb1="00000000"/>' } as const;
  const pixels = { charset: '00', family: 'auto', pitch: 'default', extra: '<w:notTrueType/>' } as const;
  expect(readFonts(writeFonts(['Arial', 'Fixedsys'], { Arial: info, Fixedsys: pixels })).map((one) => one.info)).toEqual([info, pixels]);
});

it('reads names in files from before Unicode in the code page of their font', () => {
  const names = [[0x88, [0xb2, 0xd3, 0xa9, 0xfa, 0xc5, 0xe9]], [0, [0x43, 0x61, 0x66, 0xe9]]] as const;
  const entries = names.flatMap(([charset, name]) => [6 + name.length, 0x31, 0x90, 1, charset, 0, ...name, 0]);
  expect(readFonts(Uint8Array.from([0, 0, ...entries]), 1252).map(({ name }) => name)).toEqual(['細明體', 'Café']);
});
