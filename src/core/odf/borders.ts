// Lines around text, cells and frames: fo:border="0.75pt double #1f4e79", with fo:padding for the room inside and, for
// lines made of two, style:border-line-width="0.25pt 0.25pt 0.25pt": the inner line, the gap, the outer line.
import type { Color } from '../color.ts';
import type { Line } from '../drawing/model.ts';
import { entryOf, setEntry } from '../entries.ts';
import type { BorderLine, BoxShadow } from '../text/properties.ts';
import type { XmlElement } from '../package/xml.ts';
import { color, complexColor, length, round, toLength, words, writeComplexColor, type Attributes } from './values.ts';

export const SIDES = ['top', 'right', 'bottom', 'left'] as const;
export type Side = (typeof SIDES)[number];

const STYLES = words<string>({
  none: 'none', hidden: 'none', solid: 'single', double: 'double', dotted: 'dotted', dashed: 'dashed', 'fine-dashed': 'dashSmallGap', 'dash-dot': 'dotDash', 'dash-dot-dot': 'dotDotDash',
  'double-thin': 'double', groove: 'threeDEngrave', ridge: 'threeDEmboss', inset: 'inset', outset: 'outset',
});
const WIDTHS: Readonly<Record<string, number>> = { thin: 0.75, medium: 1.5, thick: 2.25 };

// Word gives the width of one of the lines a border is made of, OpenDocument that of all of it with the gaps. Of three lines
// the one in the middle cannot be said.
type Parts = readonly [inner: number, gap: number, outer: number];
const THIN = 0.75, thirds = (total: number): Parts => [total / 3, total / 3, total / 3];
const PARTS: Readonly<Record<string, (width: number) => Parts>> = {
  double: (w) => [w, w, w], triple: (w) => [w, 3 * w, w], doubleWave: (w) => [w, w, w],
  thinThickSmallGap: (w) => [THIN, THIN, w], thickThinSmallGap: (w) => [w, THIN, THIN], thinThickThinSmallGap: (w) => thirds(w + 4 * THIN),
  thinThickMediumGap: (w) => [w / 2, w / 2, w], thickThinMediumGap: (w) => [w, w / 2, w / 2], thinThickThinMediumGap: (w) => thirds(3 * w),
  thinThickLargeGap: (w) => [THIN, w, 2 * THIN], thickThinLargeGap: (w) => [2 * THIN, w, THIN], thinThickThinLargeGap: (w) => thirds(2 * w + 4 * THIN),
};
// Those that look raised or sunken are of several lines, too, which is not said there: a multiple of the width, and more.
const RAISED: Readonly<Record<string, readonly [times: number, more: number]>> = { threeDEmboss: [2, 0], threeDEngrave: [2, 0], inset: [2, THIN], outset: [2, THIN] };
const wholeWidth = ({ style, width }: BorderLine): number => {
  const [times, more] = entryOf(RAISED, style) ?? [1, 0];
  return entryOf(PARTS, style)?.(width).reduce((sum, part) => sum + part, 0) ?? width * times + more;
};

export interface OdfBorder {
  readonly style: string;                  // as BorderLine has it
  readonly width: number;                  // of all of it
  readonly color?: Color;
}

export function parseBorder(text: string | undefined): OdfBorder | undefined {
  if (text === undefined) return undefined;
  let style: string | undefined, width: number | undefined, found: Color | undefined;
  for (const word of text.trim().split(/\s+/)) {
    const line = STYLES.read(word);
    if (line) style = line;
    else if (word.startsWith('#')) found = color(word);
    else width ??= entryOf(WIDTHS, word) ?? length(word);
  }
  if (style === undefined && width === undefined) return undefined;
  if (style === 'none' || width === 0) return NONE;
  return { style: style ?? 'single', width: width ?? WIDTHS['medium']!, color: found ?? { rgb: '000000' } };
}
const NONE: OdfBorder = { style: 'none', width: 0 };

// What a border takes at its side of the text.
export const roomIn = (line: BorderLine | undefined): number => (line ? (line.style === 'none' ? 0 : wholeWidth(line)) + (line.space ?? 0) : 0);

// `bare`: with the room for text at sides that have no line, too.
export function readBorders(attributes: Attributes, element?: XmlElement, bare = false): Partial<Record<Side, BorderLine>> {
  const result: Partial<Record<Side, BorderLine>> = {};
  for (const side of SIDES) {
    const border = parseBorder(attributes[`fo:border-${side}`] ?? attributes['fo:border'] ?? attributes[`loext:border-${side}`] ?? attributes['loext:border']);
    const space = readPadding(attributes, side) ?? length(attributes[`loext:padding-${side}`] ?? attributes['loext:padding']);
    if (!border) {
      if (bare && space) result[side] = { ...NONE, space };
      continue;
    }
    const themed = complexColor(element, `loext:border-${side}-complex-color`);
    result[side] = {
      ...splitLines(border, attributes[`style:border-line-width-${side}`] ?? attributes['style:border-line-width']),
      ...(themed && { color: themed }), ...(space && (bare || border.style !== 'none') && { space }),
    };
  }
  return result;
}

export const readPadding = (attributes: Attributes, side: Side): number | undefined => length(attributes[`fo:padding-${side}`] ?? attributes['fo:padding']);

// Which of Word's borders a pair of lines is, by which of the two is the thicker one, and by how far apart they are.
function splitLines(border: OdfBorder, widths: string | undefined): BorderLine {
  if (border.style !== 'double') {
    const [times, more] = entryOf(RAISED, border.style) ?? [1, 0];
    return times === 1 ? border : { ...border, width: round(Math.max(border.width - more, 0.25) / times) };
  }
  const [inner, gap = 0, outer] = (widths ?? '').trim().split(/\s+/).map(length);
  if (!inner || !outer) return { ...border, width: round(border.width / 3) };
  const thick = Math.max(inner, outer), thin = Math.min(inner, outer), is = (value: number, wanted: number): boolean => Math.abs(value - wanted) < 0.1;
  if (thick <= thin * 1.4) return { ...border, width: inner };
  const kind = is(thin, THIN) && is(gap, THIN) ? 'Small' : is(thin, THIN) && is(thick, 2 * THIN) ? 'Large' : is(thin, thick / 2) && is(gap, thin) ? 'Medium' : 'Small';
  return { ...border, style: `${inner > outer ? 'thickThin' : 'thinThick'}${kind}Gap`, width: kind === 'Large' ? gap : thick };
}

const DASHES: Readonly<Record<string, string>> = { dashDotStroked: 'dash-dot', wave: 'solid', doubleWave: 'double', thick: 'solid', triple: 'double', words: 'solid', dotDotDash: 'dash-dot-dot' };

const nameOf = (style: string): string => STYLES.write(style) ?? entryOf(DASHES, style) ?? (Object.hasOwn(PARTS, style) ? 'double' : 'solid');

export function formatBorder(line: BorderLine, rgb: (color: Color) => string): string {
  if (line.style === 'none') return 'none';
  return `${toLength(Math.max(wholeWidth(line), 0.05))} ${nameOf(line.style)} #${line.color ? rgb(line.color) : '000000'}`;
}

const formatWidths = ({ style, width }: BorderLine): string | undefined => entryOf(PARTS, style)?.(width).map((part) => toLength(part)).join(' ');

// The attributes for borders and the room inside them; one for all sides if they are the same.
export function writeBorders(
  borders: Partial<Record<Side, BorderLine>>, out: Record<string, string | undefined>, rgb: (color: Color) => string, children?: (element: XmlElement) => void, prefix = 'fo',
): void {
  const sided = (name: string, values: readonly (string | undefined)[], shared = true): void => {
    if (shared && values[0] !== undefined && values.every((value) => value === values[0])) setEntry(out, name, values[0]);
    else SIDES.forEach((side, i) => { if (values[i] !== undefined) out[`${name}-${side}`] = values[i]; });
  };
  const lines = SIDES.map((side) => borders[side]);
  sided(`${prefix}:border`, lines.map((line) => line && formatBorder(line, rgb)));
  sided(`${prefix}:padding`, lines.map((line) => (line && line.style !== 'none' ? toLength(line.space ?? 0) : line?.space === undefined ? undefined : toLength(line.space))));
  sided('style:border-line-width', lines.map((line) => line && formatWidths(line)));
  if (children) {
    SIDES.forEach((side, i) => {
      const themed = writeComplexColor(lines[i]?.color, `loext:border-${side}-complex-color`);
      if (themed) children(themed);
    });
  }
}

// ---- as outlines have them ----

const DASHED: Readonly<Record<string, string>> = { dotted: 'sysDot', dashed: 'dash', dashSmallGap: 'sysDash', dotDash: 'dashDot', dotDotDash: 'lgDashDotDot' };

export function toLine(border: BorderLine): Line {
  const { style, color: own } = border;
  if (style === 'none') return { fill: { type: 'none' } };
  const compound = style === 'double' ? 'double' : style.startsWith('thinThick') ? 'thinThick' : style.startsWith('thickThin') ? 'thickThin' : undefined;
  const dash = entryOf(DASHED, style);
  return { fill: { type: 'solid', color: own ?? { rgb: '000000' } }, width: round(wholeWidth(border)), ...(dash && { dash }), ...(compound && { compound }) };
}

export function fromLine({ fill, width = 0.75, dash, compound }: Line): BorderLine | undefined {
  if (!fill) return undefined;
  if (fill.type === 'none' || width === 0) return { style: 'none', width: 0 };
  const shown = fill.type === 'solid' ? fill.color : fill.type === 'gradient' ? fill.stops[0]?.color : undefined;
  const dashed = typeof dash === 'string' && dash !== 'solid' ? Object.keys(DASHED).find((name) => entryOf(DASHED, name) === dash) ?? (/dot/i.test(dash) ? 'dotDash' : 'dashed') : undefined;
  const style = compound === 'thinThick' ? 'thinThickMediumGap' : compound === 'thickThin' ? 'thickThinMediumGap' : compound && compound !== 'single' ? 'double' : dashed ?? 'single';
  return { style, width: round(width / wholeWidth({ style, width: 1 })), ...(shown && { color: shown }) };
}

export const BORDER_NAMES: readonly string[] = ['', ...SIDES.map((side) => `-${side}`)].flatMap((side) =>
  [`fo:border${side}`, `fo:padding${side}`, `style:border-line-width${side}`, `loext:border${side}-complex-color`]);

// ---- shadows ----

// '#808080 0.18cm 0.18cm', as paragraphs, text frames and cells have it
export function readShadow(text: string): BoxShadow | undefined {
  const parts = text.trim().split(/\s+/), [x, y] = parts.map(length).filter((value) => value !== undefined);
  return x === undefined || y === undefined ? undefined : { color: parts.map(color).find((value) => value !== undefined) ?? { rgb: '808080' }, x, y };
}
export const writeShadow = ({ color: own, x, y }: BoxShadow, rgb: (color: Color) => string): string => `#${rgb(own).toLowerCase()} ${toLength(x)} ${toLength(y)}`;
