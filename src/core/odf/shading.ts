// Word's shadings are patterns of two colors; here there is one color behind text, so a pattern becomes the mix of its two.
import { parseRgb, toHex, type Color } from '../color.ts';
import type { Shading } from '../text/properties.ts';
import { color, complexColor, writeComplexColor } from './values.ts';
import type { XmlElement, XmlNode } from '../package/xml.ts';

export const NO_SHADING: Shading = { fill: { auto: true } };

export function readShading(text: string | undefined, element: XmlElement, themed: string): Shading | undefined {
  if (text === undefined) return undefined;
  const fill = complexColor(element, themed) ?? color(text);
  return fill ? { fill } : NO_SHADING;
}

// How much of a pattern is in its own color rather than the one behind it.
const coverage = (pattern: string | undefined): number => {
  if (!pattern || pattern === 'clear' || pattern === 'nil') return 0;
  if (pattern === 'solid') return 1;
  const share = /^pct(\d+)$/.exec(pattern)?.[1];
  return share ? Number(share) / 100 : pattern.startsWith('thin') ? 0.25 : 0.5;
};

export function writeShading(shading: Shading | undefined, rgb: (color: Color) => string, themed: string, children: XmlNode[]): string | undefined {
  if (!shading) return undefined;
  const { fill = { auto: true }, color: over = { auto: true }, pattern } = shading, share = coverage(pattern);
  const hex = (color: Color, automatic: string): string => ('auto' in color ? automatic : rgb(color));
  if (share === 0) {
    if ('auto' in fill) return 'transparent';
    const theme = writeComplexColor(fill, themed);
    if (theme) children.push(theme);
    return `#${rgb(fill)}`;
  }
  const front = parseRgb(hex(over, '000000')), back = parseRgb(hex(fill, 'FFFFFF'));
  const mix = (i: 0 | 1 | 2): number => front[i] * share + back[i] * (1 - share);
  return `#${toHex([mix(0), mix(1), mix(2), 1])}`;
}
