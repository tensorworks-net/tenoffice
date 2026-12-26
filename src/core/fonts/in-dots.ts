// Fonts with the heights that they have on a printer of 600 dots per inch. Writer lays text out for such a one, whatever it
// is shown on: size, ascent, descent and gap are whole dots there, and the height of a line is in twentieths of a point.
// At 11 points that is a tenth of a point more for each line than the font asks for.
import type { FontMetrics, Fonts } from './fonts.ts';

const DOTS = 600 / 72, TWIPS = 1440 / 600;

const known = new WeakMap<Fonts, Fonts>();

export function inDots(fonts: Fonts): Fonts {
  let made = known.get(fonts);
  if (made) return made;
  const { families, written, shape, file } = fonts, own = fonts.with;
  made = {
    width: (text, font, options) => fonts.width(text, font, options),
    metrics: (font, text) => rounded(fonts.metrics(font, text), font.size),
    resolve: (family) => fonts.resolve(family),
    ...(families && { families: (text, font) => families.call(fonts, text, font) }),
    ...(written && { written: (text, font, options) => written.call(fonts, text, font, options) }),
    ...(shape && { shape: (text, font, options) => shape.call(fonts, text, font, options) }),
    ...(file && { file: (font) => file.call(fonts, font) }),
    ...(own && { with: (said) => inDots(own.call(fonts, said)) }),
  };
  known.set(fonts, made);
  return made;
}

function rounded(metrics: FontMetrics, size: number): FontMetrics {
  const scale = Math.round(size * DOTS) / size;
  if (!Number.isFinite(scale)) return metrics;
  const { lineGap: gap, wordGap = gap } = metrics, above = Math.round(metrics.ascent * scale), below = Math.round(metrics.descent * scale);
  const ascent = Math.round(above * TWIPS) / 20, descent = Math.round((above + below) * TWIPS) / 20 - ascent, lineGap = Math.round(Math.round(gap * scale) * TWIPS) / 20;
  return { ...metrics, ascent, descent, lineGap, ...(wordGap !== gap && { wordGap: lineGap + wordGap - gap }) };
}
