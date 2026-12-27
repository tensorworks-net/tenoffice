import type { Fonts } from '../../../core/fonts/fonts.ts';
import type { Font } from '../../../core/paint/scene.ts';
import { DOT } from '../sizes.ts';
import { withWidths } from '../in-pixels.ts';
import { gothicWidth } from './ms-pgothic.ts';

// Letters that stand for themselves, one after the other. Others are joined or put on top of each other by the font.
const SINGLE = /^[\u0020-\u024f\u0370-\u0482\u048a-\u052f\u1e00-\u1fff\u2010-\u2027\u2030-\u205e\u20a0-\u20bf\u2100-\u22ff]*$/;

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
    const gothic = font.family === 'ＭＳ Ｐゴシック' || font.family.toLowerCase() === 'ms pgothic';
    if (!gothic && !SINGLE.test(text)) return fonts.width(text, font, options);
    const letters = lettersOf(font);
    let dots = 0;
    for (const letter of text) {
      let own = letters.get(letter);
      if (own === undefined) {
        const em = Math.round(font.size / dot), width = gothic ? gothicWidth(letter) : undefined;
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
