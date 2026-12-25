// Fonts for tests: every character is half as wide as the font is large (those of East Asia as wide as it is large,
// combining marks nothing), and a line is 0.8 above the baseline and 0.2 below it. So a test can say where everything
// has to be.
import { isWide } from '../text/unicode/line-break.ts';
import type { FontMetrics, Fonts } from './fonts.ts';

const INVISIBLE = /[\p{Mn}\p{Me}\p{Cf}]/u;

export const fixedFonts = (lineGap = 0): Fonts => ({
  width(text, font) {
    let width = 0;
    for (const char of text) width += INVISIBLE.test(char) ? 0 : isWide(char.codePointAt(0)!) ? font.size : font.size / 2;
    return width;
  },
  metrics: ({ size }): FontMetrics => ({
    ascent: 0.8 * size, descent: 0.2 * size, lineGap: lineGap * size, underlinePosition: 0.1 * size,
    underlineThickness: 0.05 * size,
    strikePosition: 0.25 * size, xHeight: 0.5 * size, capHeight: 0.7 * size, size,
  }),
  resolve: (family) => family,
});
