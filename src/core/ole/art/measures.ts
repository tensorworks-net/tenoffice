// Fonts for what has to be laid out to be written, where nobody has given any: a chart becomes shapes, and the cells of a
// table are as high as their text makes them. Good for the fonts that Office comes with, whose measures are known here,
// and near enough for others.
import { provide } from '../../fonts/extras.ts';
import { OFFICE_DATA_MORE } from '../../fonts/office-data-more.ts';
import { officeFont } from '../../fonts/office-fonts.ts';
import type { FontMetrics, Fonts } from '../../fonts/fonts.ts';
import { standardFont } from '../../paint/pdf/standard-fonts.ts';
import type { Font } from '../../paint/scene.ts';
import { isWide } from '../../text/unicode/line-break.ts';

const USUAL = 'Arial', INVISIBLE = /[\p{Mn}\p{Me}\p{Cf}]/u;
const measured = (font: Font) => {
  provide({ office: OFFICE_DATA_MORE });
  return officeFont(font) ?? officeFont({ ...font, family: USUAL })!;
};

// How much narrower or wider than Helvetica, Times or Courier a font is of which only the heights are known.
const NARROW = [[/narrow|condensed/i, 0.82], [/^calibri/i, 0.91], [/^cambria/i, 1.06]] as const, LATIN = 0x250;

export const writtenFonts: Fonts = {
  width(text, font, options) {
    const known = measured(font), whole = known.width(text, options?.features);
    if (whole !== undefined) return whole * font.size;
    const standard = standardFont(font), scale = NARROW.find(([name]) => name.test(font.family))?.[1] ?? 1;
    let sum = 0;
    for (const char of text) {
      const code = char.codePointAt(0)!;
      sum += known.width(char) ?? (INVISIBLE.test(char) ? 0 : code < LATIN ? standard.encode(char).width * scale : isWide(code) ? 1 : 0.55 * scale);
    }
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
