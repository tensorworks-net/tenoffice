// Text of automatic color is black or white, whichever can be read on what is behind it: the shape's own fill, else the
// page's. In the model these are the theme's colors for text and for the background.
import { parseRgb, type Color } from '../color.ts';
import type { Fill } from '../drawing/model.ts';
import { graphicOf } from './look.ts';
import type { OdfStyle, OdfStyles } from './styles.ts';
import { graphicOfCell } from './table-styles.ts';
import { opacityOf, percent, type Attributes } from './values.ts';

export type Ink = 'tx1' | 'bg1';

const LIMIT = 156;                         // measured in LibreOffice

// The ink for a fill, or nothing when there is no fill.
export function inkOn(look: Attributes, styles: OdfStyles): Ink | undefined {
  const type = look['draw:fill'];
  if (type === undefined || type === 'none') return undefined;
  const gradient = type === 'gradient' ? styles.named('draw:gradient', look['draw:fill-gradient-name'])?.attributes : undefined;
  if (type !== 'solid' && !gradient) return 'tx1';
  return inkFor(gradient ? [gradient['draw:start-color'], gradient['draw:end-color']] : [look['draw:fill-color']], percent(look['draw:opacity']));
}
// The same for a fill of ours. `rgb`: what a color is, without '#'.
export function inkOver(fill: Fill | undefined, rgb: (color: Color) => string): Ink | undefined {
  if (!fill || fill.type === 'none') return undefined;
  const colors = fill.type === 'solid' ? [fill.color] : fill.type === 'gradient' ? [fill.stops[0]!.color, fill.stops.at(-1)!.color] : undefined;
  return colors ? inkFor(colors.map((color) => `#${rgb(color)}`), opacityOf(colors[0]!)) : 'tx1';
}

function inkFor(colors: readonly (string | undefined)[], opacity = 1): Ink {
  const light = colors.reduce((sum, color) => sum + lightness(color), 0) / colors.length;
  return light * opacity + 255 * (1 - opacity) <= LIMIT ? 'bg1' : 'tx1';
}

export const inkIn = (style: OdfStyle | undefined, styles: OdfStyles): Ink | undefined =>
  inkOn((style?.family === 'table-cell' ? graphicOfCell(style, styles) : graphicOf(style, { styles })).attributes, styles);

function lightness(color: string | undefined): number {
  if (!color?.startsWith('#')) return 255;
  const [red, green, blue] = parseRgb(color.slice(1));
  return (29 * blue + 151 * green + 76 * red) / 256;
}
