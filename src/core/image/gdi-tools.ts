// What one selects into a device context: pens, brushes and fonts, and how a scene paints with them.
import type { Rgba } from '../color.ts';
import type { Media } from '../document/document.ts';
import { rectPath, solid, type Item, type Paint, type PathData, type Stroke } from '../paint/scene.ts';
import type { Color } from './dib.ts';
import type { Fonts } from '../fonts/fonts.ts';
import type { Raster } from './raster.ts';

export interface Pen {
  readonly type: 'pen';
  readonly brush?: Brush;                  // absent: draws nothing
  readonly width: number;                  // in logical units; 0 is a pixel, however large that is
  readonly cap?: Stroke['cap'];
  readonly join?: Stroke['join'];
  readonly dash?: readonly number[];       // in widths of the pen, or pixels if its width is 0
}

export type Brush =
  | { readonly type: 'brush'; readonly color?: Rgba }                            // no color: hollow
  | { readonly type: 'brush'; readonly hatch: number; readonly color: Rgba }
  | PatternBrush;

export interface PatternBrush {
  readonly type: 'brush';
  readonly pattern: Raster | Media;
  readonly mono: boolean;                  // black and white stand for the text's color and the background's, when it is used
  readonly width: number;
  readonly height: number;
}

export interface LogFont {
  readonly type: 'font';
  readonly family: string;
  readonly height: number;                 // negative: the font's size. Positive: from the top of its ascent to the bottom of its descent
  readonly width: number;                  // of the average character; 0: as designed
  readonly angle: number;                  // of the line, degrees counterclockwise
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly strike: boolean;
  readonly charset: number;
  readonly pixels?: boolean;               // the height is in those of the screen, not in logical units
}

export interface Palette {
  readonly type: 'palette';
  readonly colors: readonly Color[];
}

export type Tool = Pen | Brush | LogFont | Palette;

const BLACK: Rgba = [0, 0, 0, 1], WHITE: Rgba = [255, 255, 255, 1];
const gray = (level: number): Rgba => [level, level, level, 1];

export const BLACK_PEN: Pen = { type: 'pen', brush: { type: 'brush', color: BLACK }, width: 0 };
export const WHITE_BRUSH: Brush = { type: 'brush', color: WHITE };
const HOLLOW_BRUSH: Brush = { type: 'brush' };
export const SYSTEM_FONT: LogFont = {
  type: 'font', family: 'Arial', height: 16, width: 0, angle: 0, bold: false, italic: false, underline: false, strike: false, charset: 0, pixels: true,
};

// The objects every device context can use without creating them, by number.
export const STOCK: readonly (Tool | undefined)[] = [
  WHITE_BRUSH, { type: 'brush', color: gray(192) }, { type: 'brush', color: gray(128) }, { type: 'brush', color: gray(64) },
  { type: 'brush', color: BLACK }, HOLLOW_BRUSH, { ...BLACK_PEN, brush: WHITE_BRUSH }, BLACK_PEN, { type: 'pen', width: 0 }, undefined,
  { ...SYSTEM_FONT, family: 'Courier New' }, { ...SYSTEM_FONT, family: 'Courier New' }, SYSTEM_FONT, SYSTEM_FONT, SYSTEM_FONT, undefined,
  { ...SYSTEM_FONT, family: 'Courier New' }, SYSTEM_FONT, WHITE_BRUSH, { type: 'pen', brush: WHITE_BRUSH, width: 0 },
];

// ---- pens ----

const DASH = 1, DOT = 2, DASH_DOT = 3, DASH_DOT_DOT = 4, NULL = 5, USER_STYLE = 7, ALTERNATE = 8;
const THIN: Readonly<Record<number, readonly number[]>> = {                      // of a pixel's width
  [DASH]: [18, 6], [DOT]: [3, 3], [DASH_DOT]: [9, 6, 3, 6], [DASH_DOT_DOT]: [9, 3, 3, 3, 3, 3], [ALTERNATE]: [1, 1],
};
const THICK: Readonly<Record<number, readonly number[]>> = {
  [DASH]: [3, 1], [DOT]: [1, 1], [DASH_DOT]: [3, 1, 1, 1], [DASH_DOT_DOT]: [3, 1, 1, 1, 1, 1],
};
const CAPS = ['round', 'square', 'butt'] as const, JOINS = ['round', 'bevel', 'miter'] as const;

// `style` is PS_…: the dashes in its last four bits, then caps and joins. `custom` are the lengths for the user style.
export function createPen(style: number, width: number, brush: Brush, custom?: readonly number[]): Pen {
  const dashes = style & 15;
  if (dashes === NULL) return { type: 'pen', width: 0 };
  const dash = dashes !== USER_STYLE ? (width ? THICK : THIN)[dashes] : custom?.some((length) => length > 0) ? custom.map((length) => length / (width || 1)) : undefined;
  return { type: 'pen', brush, width, cap: CAPS[(style >> 8) & 15], join: JOINS[(style >> 12) & 15], dash };
}

// ---- brushes ----

const HOLLOW = 1, HATCHED = 2;             // BS_…

export const createBrush = (style: number, color: Rgba, hatch: number): Brush =>
  (style === HOLLOW ? HOLLOW_BRUSH : style === HATCHED ? { type: 'brush', color, hatch } : { type: 'brush', color });

export const PIXEL = 0.75;                 // of a screen, in points: what patterns are made of, whatever the file was made for
const TILE = 8 * PIXEL;
const line = (...points: number[]): PathData => [['M', points[0]! * TILE, points[1]! * TILE], ['L', points[2]! * TILE, points[3]! * TILE]];
// Lines go beyond the tile, or its corners would show.
const HATCHES: readonly (readonly PathData[])[] = [
  [line(0, 0.5, 1, 0.5)],
  [line(0.5, 0, 0.5, 1)],
  [line(-0.5, -0.5, 1.5, 1.5), line(0.5, -0.5, 1.5, 0.5), line(-0.5, 0.5, 0.5, 1.5)],
  [line(-0.5, 1.5, 1.5, -0.5), line(-0.5, 0.5, 0.5, -0.5), line(0.5, 1.5, 1.5, 0.5)],
  [line(0, 0.5, 1, 0.5), line(0.5, 0, 0.5, 1)],
  [line(-0.5, -0.5, 1.5, 1.5), line(-0.5, 1.5, 1.5, -0.5)],
];

export function patternBrush(pattern: Raster | Media, mono: boolean): PatternBrush {
  const [width, height] = 'type' in pattern ? [8, 8] : [pattern.width, pattern.height];
  return { type: 'brush', pattern, mono, width: width * PIXEL, height: height * PIXEL };
}

// `behind` is painted between the lines of a hatch, if anything. `keep` puts a picture into the scene's media.
export function brushPaint(brush: Brush, behind: Rgba | undefined, origin: readonly [number, number], keep: (picture: Raster | Media) => string): Paint | undefined {
  if ('pattern' in brush) {
    const { pattern, width, height } = brush;
    const tile: Item[] = [{ type: 'image', image: keep(pattern), bounds: { x: 0, y: 0, width, height }, smooth: false }];
    return { type: 'pattern', tile, width, height, transform: [1, 0, 0, 1, ...origin] };
  }
  if ('hatch' in brush) {
    const stroke: Stroke = { paint: solid(brush.color), width: PIXEL };
    const tile = (HATCHES[brush.hatch] ?? HATCHES[0]!).map((path): Item => ({ type: 'path', path, stroke }));
    if (behind) tile.unshift({ type: 'path', path: rectPath({ x: 0, y: 0, width: TILE, height: TILE }), fill: solid(behind) });
    return { type: 'pattern', tile, width: TILE, height: TILE, transform: [1, 0, 0, 1, ...origin] };
  }
  return brush.color && solid(brush.color);
}

// ---- fonts ----

export function fontSize(fonts: Fonts, { family, bold, italic, height }: LogFont): number {
  if (height <= 0) return -height || 12;
  const { ascent, descent } = fonts.metrics({ family, size: 100, bold, italic });
  return (height * 100) / (ascent + descent || 100);
}

// How often letters occur in a thousand of English text: the average width of a font is by definition that of these.
const FREQUENCY = 'a64b14c27d35e100f20g14h42i63j3k6l35m20n56o56p17q4r49s56t71u31v10w18x3y18z2 166';

// How much wider than designed the characters are to be, if the font says how wide.
export function fontScale(fonts: Fonts, font: LogFont, size: number): number {
  if (!font.width) return 1;
  const { family, bold, italic } = font;
  let average = 0;
  for (const [, letter, count] of FREQUENCY.matchAll(/(\D)(\d+)/g)) average += (fonts.width(letter!, { family, size, bold, italic }) * Number(count)) / 1000;
  const scale = Math.abs(font.width) / (average || 1);
  return Math.abs(scale - 1) < 0.05 ? 1 : Math.max(0.1, Math.min(10, scale));
}
