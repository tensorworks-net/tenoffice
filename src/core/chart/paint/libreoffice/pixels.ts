// LibreOffice makes room for the text of a chart as if it were on a screen: its letters, and the part of a line above the
// baseline and that below it, are whole pixels large. Then it draws them in their own size.
import type { Font } from '../../../paint/scene.ts';
import type { Fonts } from '../../../fonts/fonts.ts';

const PIXEL = 0.75;
export const wholePixels = (points: number): number => Math.max(1, Math.round(points / PIXEL)) * PIXEL;

const known = new WeakMap<Fonts, Fonts>();

export function inPixels(fonts: Fonts): Fonts {
  let own = known.get(fonts);
  if (!own) {
    known.set(fonts, own = {
      width: (text, font, options) => fonts.width(text, font, options),
      resolve: (family) => fonts.resolve(family),
      metrics(font: Font, text) {
        const { ascent, descent, ...others } = fonts.metrics({ ...font, size: wholePixels(font.size) }, text);
        return { ...others, ascent: wholePixels(ascent), descent: wholePixels(descent) };
      },
      ...(fonts.families && { families: fonts.families.bind(fonts) }), ...(fonts.written && { written: fonts.written.bind(fonts) }),
      ...(fonts.file && { file: fonts.file.bind(fonts) }), ...(fonts.ink && { ink: fonts.ink.bind(fonts) }),
    });
  }
  return own;
}
