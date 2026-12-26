// How the styles of borders look: as one or several strokes side by side, some of them dashed. Shared by the borders of
// text, paragraphs, cells, tables and pages.
import { entryOf } from '../entries.ts';
import { solid, type Item, type Paint, type PathData } from '../paint/scene.ts';
import type { Rgba } from '../color.ts';
import type { BorderLine } from './properties.ts';

const THIN = 0.75, SMALL_GAP = 0.75, LARGE_LINE = 1.5, LARGE_FROM = 3;
const edge = (w: number): number => (w < LARGE_FROM ? THIN : LARGE_LINE);

// Widths of strokes and of the gaps between them in turn, from the outside to the text, for a line of width `w`.
const STYLES: Readonly<Record<string, (w: number) => readonly number[]>> = {
  double: (w) => [w, w, w],
  triple: (w) => [w, w, w, w, w],
  thinThickSmallGap: (w) => [w, SMALL_GAP, THIN],
  thickThinSmallGap: (w) => [THIN, SMALL_GAP, w],
  thinThickThinSmallGap: (w) => [THIN, SMALL_GAP, w, SMALL_GAP, THIN],
  thinThickMediumGap: (w) => [w, w / 2, w / 2],
  thickThinMediumGap: (w) => [w / 2, w / 2, w],
  thinThickThinMediumGap: (w) => [w / 2, w / 2, w, w / 2, w / 2],
  thinThickLargeGap: (w) => [LARGE_LINE, w, THIN],
  thickThinLargeGap: (w) => [THIN, w, LARGE_LINE],
  thinThickThinLargeGap: (w) => [THIN, w, LARGE_LINE, w, THIN],
  threeDEmboss: (w) => [edge(w), w, edge(w)],
  threeDEngrave: (w) => [edge(w), w, edge(w)],
  dashDotStroked: () => [3],
};
// Waves have sizes of their own: one is as thick as it says only if that is a point and a half.
interface Waves { readonly takes: number; readonly width: number; readonly at: readonly number[] }
const wavesOf = ({ style, width }: BorderLine): Waves | undefined => (style === 'doubleWave' ? { takes: 5.25, width: THIN, at: [1.5, 3.75] }
  : style !== 'wave' ? undefined : width === 1.5 ? { takes: 3.75, width, at: [1.875] } : { takes: 3, width: THIN, at: [1.5] });

// Dashes and gaps, as multiples of the width.
const DASHES: Readonly<Record<string, readonly number[]>> = {
  dotted: [1, 1], dashed: [4, 4], dashSmallGap: [4, 1], dotDash: [4, 2, 1, 2], dotDotDash: [4, 2, 1, 2, 1, 2], dashDotStroked: [4, 2, 1, 2],
};

const partsOf = ({ style, width }: BorderLine): readonly number[] => entryOf(STYLES, style)?.(width) ?? [width];

export const isVisible = (line: BorderLine | undefined): line is BorderLine => line !== undefined && line.style !== 'none'
  && line.style !== 'nil' && line.width > 0;

// How much room a line takes across.
export const thicknessOf = (line: BorderLine | undefined): number =>
  (isVisible(line) ? wavesOf(line)?.takes ?? partsOf(line).reduce((sum, part) => sum + part, 0) : 0);

// How much room a line beside text takes, with the space between them, which counts also if the line is too thin to be seen, and
// its shadow, which takes as much as the line again (word-paragraph-formats.docx B6, word-stops-text3.docx RF24).
export const roomOfBorder = (line: BorderLine | undefined): number =>
  (line ? thicknessOf(line) * (line.shadow ? 2 : 1) + (line.space ?? 0) : 0);

// The same line beside text, with its shadow: that is below a line at the bottom and right of one at the right, and only leaves
// room outside of the others.
export function strokeBeside(line: BorderLine, color: Rgba, x: number, y: number, length: number, inward: Inward): Item[] {
  if (!line.shadow) return strokeSide(line, color, x, y, length, inward);
  const by = thicknessOf(line), isShade = inward === 'up' || inward === 'left', upright = inward === 'left' || inward === 'right', to = isShade ? -by : by;
  return [...strokeSide(line, color, upright ? x + to : x, upright ? y : y + to, length, inward),
    ...(isShade ? [{ type: 'path', path: upright ? rect(x - by, y, by, length) : rect(x, y - by, length, by), fill: solid(color) } as const] : [])];
}

// A line along one side of a box. (x, y) is where its outer edge begins, `inward` which way the box is from it.
type Inward = 'down' | 'up' | 'right' | 'left';
export function strokeSide(line: BorderLine, color: Rgba, x: number, y: number, length: number, inward: Inward): Item[] {
  const items: Item[] = [], upright = inward === 'left' || inward === 'right', sign = inward === 'down' || inward === 'right' ? 1 : -1;
  const dash = entryOf(DASHES, line.style), waves = wavesOf(line);
  if (waves) return waves.at.map((at) => wave(x, y, length, sign * at, upright, waves.width, solid(color)));
  const shades = entryOf(SHADES, line.style);
  let across = 0;
  for (const [i, part] of partsOf(line).entries()) {
    if (i % 2 === 0 || shades) {
      const near = sign * across, paint = solid(shades ? lighter(color, shades[sign > 0 ? i : 2 - i]!) : shade(line.style, color, inward));
      if (dash) {
        const at = near + (sign * part) / 2, path: PathData = upright ? [['M', x + at, y], ['L', x + at, y + length]]
          : [['M', x, y + at], ['L', x + length, y + at]];
        items.push({ type: 'path', path, stroke: { paint, width: part, dash: dash.map((step) => step * part) } });
      } else {
        const from = Math.min(near, near + sign * part);
        items.push({ type: 'path', path: rect(upright ? x + from : x, upright ? y : y + from, upright ? part : length, upright
          ? length : part), fill: paint });
      }
    }
    across += part;
  }
  return items;
}

const rect = (x: number, y: number, width: number, height: number): PathData =>
  [['M', x, y], ['L', x + width, y], ['L', x + width, y + height], ['L', x, y + height], ['Z']];

function wave(x: number, y: number, length: number, at: number, upright: boolean, width: number, paint: Paint): Item {
  const step = 3, height = 1.5, path: (readonly [string, ...number[]])[] = [];
  const point = (along: number, across: number): [number, number] => (upright ? [x + across, y + along] : [x + along, y + across]);
  path.push(['M', ...point(0, at)]);
  for (let along = 0, up = 1; along < length; along += step,
    up = -up) path.push(['Q', ...point(Math.min(along + step / 2, length), at + up * height),
    ...point(Math.min(along + step, length), at)]);
  return { type: 'path', path: path as unknown as PathData, stroke: { paint, width } };
}

// Lines that look raised or sunken in themselves, from the top or the left: how much lighter each of their parts is, on all sides
// alike. Others are lighter on the sides that catch the light, if they are not black (word-paragraph-formats.docx B6).
const SHADES: Readonly<Record<string, readonly number[]>> = { threeDEmboss: [0.75, 0.375, 0], threeDEngrave: [0, 0.375, 0.75] };
const lighter = ([red, green, blue, alpha]: Rgba, by: number): Rgba => {
  const [r, g, b] = [red, green, blue].map((part) => Math.round(part + (255 - part) * by));
  return [r!, g!, b!, alpha];
};
function shade(style: string, color: Rgba, inward: Inward): Rgba {
  if ((style !== 'outset' && style !== 'inset') || !(color[0] || color[1] || color[2])) return color;
  return (inward === 'down' || inward === 'right') === (style === 'outset') ? lighter(color, 2 / 3) : color;
}

// Page borders may also be made of little pictures (apples, hearts…), which the file only names (core/drawing/border-art). Their
// width is that of a picture.
export const isArt = (style: string): boolean => !drawnStyle(style) && style !== 'none' && style !== 'nil';
export const drawnStyle = (style: string): boolean => Object.hasOwn(STYLES, style) || Object.hasOwn(DASHES, style) || PLAIN.has(style);
const PLAIN: ReadonlySet<string> = new Set(['single', 'thick', 'wave', 'doubleWave', 'outset', 'inset']);
