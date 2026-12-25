// Fonts for what has to be laid out to be written, where nobody has given any: a chart becomes shapes, and the cells of a
// table are as high as their text makes them. Good for the fonts that Office comes with, whose measures are known here,
// and near enough for others.
import { officeFont } from '../../fonts/office-fonts.ts';
import type { FontMetrics, Fonts } from '../../fonts/fonts.ts';
import type { Font } from '../../paint/scene.ts';
import { isWide } from '../../text/unicode/line-break.ts';

const USUAL = 'Arial', INVISIBLE = /[\p{Mn}\p{Me}\p{Cf}]/u;
const measured = (font: Font) => officeFont(font) ?? officeFont({ ...font, family: USUAL })!;

export const writtenFonts: Fonts = {
  width(text, font) {
    const known = measured(font), whole = known.width(text);
    if (whole !== undefined) return whole * font.size;
    let sum = 0;
    for (const char of text) sum += known.width(char) ?? (INVISIBLE.test(char) ? 0 : isWide(char.codePointAt(0)!) ? 1 : 0.55);
    return sum * font.size;
  },
  metrics(font): FontMetrics {
    const { size } = font, at = (part: number | undefined, usual: number): number => (part ?? usual) * size;
    const [ascent, descent, lineGap, underlinePosition, underlineThickness, strikePosition, xHeight, capHeight] = measured(font).heights;
    return {
      ascent: at(ascent, 0.9), descent: at(descent, 0.2), lineGap: at(lineGap, 0), underlinePosition: at(underlinePosition, 0.1), underlineThickness: at(underlineThickness, 0.05),
      strikePosition: at(strikePosition, 0.25), xHeight: at(xHeight, 0.5), capHeight: at(capHeight, 0.7), size,
    };
  },
  resolve: (family) => family,
};
