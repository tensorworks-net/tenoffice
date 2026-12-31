// How the numbers of Office's fonts are written: the characters of which something is known, and digits of six bits.

// The characters of which widths are kept. Letters with accents are as wide as those without.
export const WIDTH_CHARACTERS = `${Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('')}\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u20ac\u00a3\u00a7\u00a9\u00ab\u00ae\u00b0\u00b7\u00bb\u00d7\u00df\u00e6\u00f8\u0131\u2122`;
export const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

// PowerPoint uses the original kern table in these faces. Some of the newer GPOS pairs differ.
export const SLIDE_FAMILIES = ['aptos', 'aptos display', 'aptos narrow', 'arial', 'calibri', 'calibri light', 'cambria', 'segoe ui', 'tahoma', 'times new roman', 'trebuchet ms', 'verdana'];
// East Asian faces of which that table is known too, often to be missing: there PowerPoint kerns nothing.
export const SLIDE_KERNED = [...SLIDE_FAMILIES, 'dengxian', 'dotum', 'gungsuh', 'malgun gothic', 'meiryo ui', 'microsoft jhenghei', 'microsoft jhenghei ui',
  'microsoft yahei', 'microsoft yahei ui', 'yu gothic', 'yu gothic light', 'yu gothic ui'];
export const SLIDE_SYMBOLS = '¥¢¤₩₹₽₫₺₦⁄‰±÷−¦¬µ¶¿¡ÆŒØÐðĲĳŊŋẞŁłœĐđÞþªº†‡ƒ\u2010\u037e\ufd3e\ufd3f';

// PowerPoint positions glyphs on eighths of a point, with 25 smaller divisions (1/200 pt) for each kern adjustment.
export const KERN_STEPS = 25;
// Half a division goes away from zero for both wider and closer pairs.
export const roundKern = (steps: number): number => steps < 0 ? -Math.round(-steps) : Math.round(steps);

const range = (first: number, last: number): string => Array.from({ length: last - first + 1 }, (_, i) => String.fromCharCode(first + i)).join('');

// MS PMincho, Meiryo UI and Yu Gothic UI have proportional punctuation, kana and East Asian forms of Western letters.
export const kanaCharacters = (): string => range(0x3000, 0x301f) + range(0x3041, 0x3096) + range(0x309b, 0x30ff) + range(0xff01, 0xff5e) + range(0xff61, 0xff9f);
export const minchoCharacters = (): string => WIDTH_CHARACTERS + kanaCharacters();

// MS PGothic and MS UI Gothic differ in the two syllabaries. They agree on signs, Western letters and half-width kana.
export function gothicCharacters(kana: boolean): string {
  return kana ? range(0x3040, 0x30ff) : range(0x20, 0x7e) + range(0xa0, 0xff) + range(0x2000, 0x205f) + range(0x20a0, 0x20b1) + range(0x3000, 0x303f) + range(0xff01, 0xffee);
}

const ACCENTS = /[\u0300-\u036f]/g;
// Combining tone marks and kana, and decomposed Hangul, still need normalization.
const BASE = /^[\x20-\x7e\u3000-\u3029\u3030-\u303f\u3041-\u3096\u30a0-\u30ff\u3400-\u9fff\uac00-\ud7a3\uff01-\uff9f]*$/;
export const baseLetter = (text: string): string => BASE.test(text) ? text : text.normalize('NFD').replace(ACCENTS, '').normalize('NFC').replaceAll('\u00a0', ' ');
