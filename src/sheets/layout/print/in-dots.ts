import type { Fonts } from '../../../core/fonts/fonts.ts';
import { isItself } from '../../../core/fonts/substitutes.ts';
import type { Font } from '../../../core/paint/scene.ts';
import { DOT } from '../sizes.ts';
import { withWidths } from '../in-pixels.ts';
import { gothicWidth } from './ms-pgothic.ts';

// Letters that stand for themselves, one after the other. Others are joined or put on top of each other by the font.
const SINGLE = /^[\u0020-\u024f\u0370-\u0482\u048a-\u052f\u1e00-\u1fff\u2010-\u2027\u2030-\u205e\u20a0-\u20bf\u2100-\u22ff]*$/;

// SymbolMT in an Excel 2021 PDF. The glyphs stored as ASCII 32 to 126 use
// these advances in thousandths of an em. OpenSymbol makes spaces twice as wide.
const SYMBOL = [
  250, 333, 713, 500, 549, 833, 778, 439, 333, 333, 500, 549, 250, 549, 250, 278, 500, 500, 500, 500,
  500, 500, 500, 500, 500, 500, 278, 278, 549, 549, 549, 444, 549, 722, 667, 722, 612, 611, 763, 603,
  722, 333, 631, 722, 686, 889, 722, 722, 768, 741, 556, 592, 611, 690, 439, 768, 645, 795, 611, 333,
  863, 333, 658, 500, 500, 631, 549, 549, 494, 439, 521, 411, 603, 329, 603, 549, 549, 576, 521, 549,
  549, 521, 549, 603, 439, 576, 713, 686, 493, 686, 494, 480, 200, 480, 549,
];

// How Excel sets text on a printer: in a size of whole dots, and each letter whole dots wide. A line of Arial 10 is 0.7 % shorter
// than its letters are, and words in Excel's PDFs are as long as this says to a tenth of a dot. `scale`: how large the sheet is
// printed.
export function inDots(fonts: Fonts, scale: number): Fonts {
  const dot = DOT / scale, known = new Map<string, Map<string, number>>();
  const lettersOf = ({ family, size, bold = false, italic = false }: Font): Map<string, number> => {
    const key = `${family}|${size}|${bold}|${italic}`;
    let letters = known.get(key);
    if (!letters) known.set(key, (letters = new Map()));
    return letters;
  };
  const width: Fonts['width'] = (text, font, options) => {
    const family = font.family.toLowerCase(), gothic = font.family === 'ＭＳ Ｐゴシック' || family === 'ms pgothic';
    const symbol = family === 'symbol' && !font.bold && !font.italic && !isItself(font.family, fonts.resolve(font.family));
    if (!gothic && !SINGLE.test(text)) return fonts.width(text, font, options);
    const letters = lettersOf(font);
    let dots = 0;
    for (const letter of text) {
      let own = letters.get(letter);
      if (own === undefined) {
        const em = Math.round(font.size / dot), width = gothic ? gothicWidth(letter) : symbol ? SYMBOL[letter.charCodeAt(0) - 32] : undefined;
        if (width === undefined && gothic && !SINGLE.test(letter)) return fonts.width(text, font, options);
        own = Math.round(width === undefined ? fonts.width(letter, { ...font, size: em * DOT }, options) / DOT : em * width / 1000);
        letters.set(letter, own);
      }
      dots += own;
    }
    return dots * dot;
  };
  return withWidths(fonts, width);
}
