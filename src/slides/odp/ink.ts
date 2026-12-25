// Text of automatic color is black or white, whichever can be read on what is behind it: the shape's own fill, else the
// page's. In the model these are the theme's colors for text and for the background.
import { parseRgb } from '../../core/color.ts';
import { graphicOf } from '../../core/odf/look.ts';
import type { OdfStyle, OdfStyles } from '../../core/odf/styles.ts';
import { graphicOfCell } from '../../core/odf/tables.ts';
import { percent, type Attributes } from '../../core/odf/values.ts';

export type Ink = 'tx1' | 'bg1';

const LIMIT = 156;                         // measured in LibreOffice

// The ink for a fill, or nothing when there is no fill.
export function inkOn(look: Attributes, styles: OdfStyles): Ink | undefined {
  const type = look['draw:fill'];
  if (type === undefined || type === 'none') return undefined;
  const gradient = type === 'gradient' ? styles.named('draw:gradient', look['draw:fill-gradient-name'])?.attributes : undefined;
  if (type !== 'solid' && !gradient) return 'tx1';
  const colors = gradient ? [gradient['draw:start-color'], gradient['draw:end-color']] : [look['draw:fill-color']];
  const light = colors.reduce((sum, color) => sum + lightness(color), 0) / colors.length, opacity = percent(look['draw:opacity']) ?? 1;
  return light * opacity + 255 * (1 - opacity) <= LIMIT ? 'bg1' : 'tx1';
}

export const inkIn = (style: OdfStyle | undefined, styles: OdfStyles): Ink | undefined =>
  inkOn((style?.family === 'table-cell' ? graphicOfCell(style, styles) : graphicOf(style, { styles })).attributes, styles);

function lightness(color: string | undefined): number {
  if (!color?.startsWith('#')) return 255;
  const [red, green, blue] = parseRgb(color.slice(1));
  return (29 * blue + 151 * green + 76 * red) / 256;
}
