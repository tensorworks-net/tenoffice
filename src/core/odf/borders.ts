// Lines around text, cells and frames: fo:border="0.75pt double #1f4e79", with fo:padding for the room inside and, for
// lines made of two, style:border-line-width="0.25pt 0.25pt 0.25pt": the inner line, the gap, the outer line.
import type { Color } from '../color.ts';
import type { Line } from '../drawing/model.ts';
import { entryOf, setEntry } from '../entries.ts';
import type { BorderLine } from '../text/properties.ts';
import type { XmlElement } from '../package/xml.ts';
import { color, complexColor, length, round, toLength, words, writeComplexColor, type Attributes } from './values.ts';

export const SIDES = ['top', 'right', 'bottom', 'left'] as const;
export type Side = (typeof SIDES)[number];

const STYLES = words<string>({
  none: 'none', hidden: 'none', solid: 'single', double: 'double', dotted: 'dotted', dashed: 'dashed', 'fine-dashed': 'dashSmallGap', 'dash-dot': 'dotDash', 'dash-dot-dot': 'dotDotDash',
  'double-thin': 'double', groove: 'threeDEngrave', ridge: 'threeDEmboss', inset: 'inset', outset: 'outset',
});
const WIDTHS: Readonly<Record<string, number>> = { thin: 0.75, medium: 1.5, thick: 2.25 };

// Word gives the width of one of the lines a border is made of, OpenDocument that of all of it with the gaps: how many
// times the one is the other.
const PARTS: Readonly<Record<string, readonly [inner: number, gap: number, outer: number]>> = {
  double: [1, 1, 1], triple: [1, 3, 1], doubleWave: [1, 1, 1],
  thinThickSmallGap: [1, 0.5, 0.5], thickThinSmallGap: [0.5, 0.5, 1], thinThickMediumGap: [1, 0.5, 0.5], thickThinMediumGap: [0.5, 0.5, 1],
  thinThickLargeGap: [1, 1, 0.5], thickThinLargeGap: [0.5, 1, 1], thinThickThinSmallGap: [1, 1, 1], thinThickThinMediumGap: [1, 1, 1], thinThickThinLargeGap: [1, 1, 1],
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

// `bare`: with the room for text at sides that have no line, too.
export function readBorders(attributes: Attributes, element?: XmlElement, bare = false): Partial<Record<Side, BorderLine>> {
  const result: Partial<Record<Side, BorderLine>> = {};
  for (const side of SIDES) {
    const border = parseBorder(attributes[`fo:border-${side}`] ?? attributes['fo:border'] ?? attributes[`loext:border-${side}`] ?? attributes['loext:border']);
    if (!border) continue;
    const space = readPadding(attributes, side) ?? length(attributes[`loext:padding-${side}`] ?? attributes['loext:padding']);
    const themed = complexColor(element, `loext:border-${side}-complex-color`);
    result[side] = {
      ...splitLines(border, attributes[`style:border-line-width-${side}`] ?? attributes['style:border-line-width']),
      ...(themed && { color: themed }), ...(space && (bare || border.style !== 'none') && { space }),
    };
  }
  return result;
}

export const readPadding = (attributes: Attributes, side: Side): number | undefined => length(attributes[`fo:padding-${side}`] ?? attributes['fo:padding']);

// Which of Word's borders a pair of lines is, by which of the two is the thicker one.
function splitLines(border: OdfBorder, widths: string | undefined): BorderLine {
  if (border.style !== 'double') return border;
  const [inner, , outer] = (widths ?? '').trim().split(/\s+/).map(length);
  if (!inner || !outer) return { ...border, width: round(border.width / 3) };
  if (inner > outer * 1.4) return { ...border, style: 'thinThickSmallGap', width: inner };
  if (outer > inner * 1.4) return { ...border, style: 'thickThinSmallGap', width: outer };
  return { ...border, width: inner };
}

const DASHES: Readonly<Record<string, string>> = { dashDotStroked: 'dash-dot', wave: 'solid', doubleWave: 'double', thick: 'solid', triple: 'double', words: 'solid', dotDotDash: 'dash-dot-dot' };

const nameOf = (style: string): string => STYLES.write(style) ?? entryOf(DASHES, style) ?? (Object.hasOwn(PARTS, style) ? 'double' : 'solid');

export function formatBorder({ style, width, color }: BorderLine, rgb: (color: Color) => string): string {
  if (style === 'none') return 'none';
  const total = (entryOf(PARTS, style) ?? [1]).reduce((sum, part) => sum + part, 0) * width;
  return `${toLength(Math.max(total, 0.05))} ${nameOf(style)} #${color ? rgb(color) : '000000'}`;
}

const formatWidths = ({ style, width }: BorderLine): string | undefined => entryOf(PARTS, style)?.map((part) => toLength(part * width)).join(' ');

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

export function toLine({ style, width, color: own }: BorderLine): Line {
  if (style === 'none') return { fill: { type: 'none' } };
  const compound = style === 'double' ? 'double' : style.startsWith('thinThick') ? 'thinThick' : style.startsWith('thickThin') ? 'thickThin' : undefined;
  const total = (entryOf(PARTS, style) ?? [1]).reduce((sum, part) => sum + part, 0) * width, dash = entryOf(DASHED, style);
  return { fill: { type: 'solid', color: own ?? { rgb: '000000' } }, width: round(total), ...(dash && { dash }), ...(compound && { compound }) };
}

export function fromLine({ fill, width = 0.75, dash, compound }: Line): BorderLine | undefined {
  if (!fill) return undefined;
  if (fill.type === 'none' || width === 0) return { style: 'none', width: 0 };
  const shown = fill.type === 'solid' ? fill.color : fill.type === 'gradient' ? fill.stops[0]?.color : undefined;
  const dashed = typeof dash === 'string' && dash !== 'solid' ? Object.keys(DASHED).find((name) => entryOf(DASHED, name) === dash) ?? (/dot/i.test(dash) ? 'dotDash' : 'dashed') : undefined;
  const style = compound === 'thinThick' ? 'thinThickSmallGap' : compound === 'thickThin' ? 'thickThinSmallGap' : compound && compound !== 'single' ? 'double' : dashed ?? 'single';
  const parts = entryOf(PARTS, style) ?? [1];
  return { style, width: round(width / parts.reduce((sum, part) => sum + part, 0)), ...(shown && { color: shown }) };
}

export const BORDER_NAMES: readonly string[] = ['', ...SIDES.map((side) => `-${side}`)].flatMap((side) =>
  [`fo:border${side}`, `fo:padding${side}`, `style:border-line-width${side}`, `loext:border${side}-complex-color`]);
