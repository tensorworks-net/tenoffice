// How many pixels the widest digit of a default font is on Excel's screen, which widths of columns are counted in. Asked of Excel
// 2021 with a workbook whose style Normal got one font after the other: letters are fitted to pixels there, so it does not follow
// from their outlines. What Windows does not have is Arial.
import type { CellFont } from './model.ts';

const SIZES = [8, 9, 10, 11, 12, 14, 16, 20];
const FONTS: Readonly<Record<string, string>> = {
  '5 5 6 7 7 9 10 12': 'Arial Narrow',
  '5 6 6 7 8 9 10 13': 'Garamond, PMingLiU',
  '6 6 6 7 8 9 11 14': 'Times New Roman',
  '6 6 7 7 8 10 11 14': 'Calibri, Aptos Narrow',
  '6 6 7 7 9 10 11 14': 'MS Sans Serif',
  '6 6 7 8 8 10 11 14': 'Calibri Light, Aptos Display, Trebuchet MS, Book Antiqua, Corbel, Gill Sans MT, Palatino Linotype, MS Gothic, MS PGothic, MS Mincho, SimSun, DengXian',
  '6 6 7 8 9 10 10 16': 'Batang',
  '6 6 7 8 9 10 11 14': 'Aptos',
  '6 6 7 8 9 10 11 15': 'Segoe UI',
  '6 6 7 8 9 10 11 16': 'Gulim',
  '6 7 7 8 9 10 11 15': 'Tahoma, Constantia, Impact, Rockwell',
  '6 7 7 8 9 10 12 15': 'Consolas, Candara, Tw Cen MT, Microsoft Sans Serif, Malgun Gothic',
  '6 7 7 8 9 11 12 15': 'Arial, Cambria, Century Gothic, Century, Yu Gothic',
  '6 7 8 9 9 11 12 16': 'Franklin Gothic Book, Microsoft YaHei, Microsoft JhengHei',
  '7 7 8 9 10 11 13 16': 'Courier New, Lucida Console',
  '7 7 8 9 10 12 13 16': 'Comic Sans MS',
  '7 7 8 9 10 12 13 17': 'Bookman Old Style, Meiryo',
  '7 8 8 9 10 12 13 17': 'Lucida Sans Unicode, Lucida Sans',
  '7 8 8 10 10 12 13 17': 'Verdana',
  '7 8 9 10 11 13 14 18': 'Arial Black',
  '8 8 8 8 9 9 12 16': 'Courier',
  '8 8 9 9 10 12 13 17': 'Georgia',
};
const DIGITS = new Map(Object.entries(FONTS).flatMap(([pixels, fonts]) => fonts.split(', ').map((font) => [font.toLowerCase(), pixels.split(' ').map(Number)] as const)));

// Undefined: nobody has asked for this one.
export const askedDigit = (family: string, size: number): number | undefined => DIGITS.get(family.toLowerCase())?.[SIZES.indexOf(size)];

// For any font, without its measures. Between the sizes that were asked for it is in proportion to the nearest.
export function digitPixels({ font, size = 11 }: CellFont = {}): number {
  const digits = DIGITS.get((font?.latin ?? font?.eastAsian ?? 'Calibri').toLowerCase()) ?? DIGITS.get('arial')!;
  const nearest = SIZES.reduce((best, one) => (Math.abs(one - size) < Math.abs(best - size) ? one : best));
  return Math.max(1, Math.round((digits[SIZES.indexOf(nearest)]! * size) / nearest));
}
