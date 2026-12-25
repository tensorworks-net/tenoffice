// Lines, their ends, and shadows (MS-ODRAW 2.3.8 and 2.3.13).
import type { Effects, Line, LineEnd, Shadow } from '../../drawing/model.ts';
import { emu } from '../../units.ts';
import { colorOf, withOpacity } from './color.ts';
import { patternFill, type LookContext } from './fill.ts';
import type { ArtArray, ArtProps } from './properties.ts';

export const DASHES = ['solid', 'sysDash', 'sysDot', 'sysDashDot', 'sysDashDotDot', 'dot', 'dash', 'lgDash', 'dashDot', 'lgDashDot', 'lgDashDotDot'] as const;
export const COMPOUNDS = ['single', 'double', 'thickThin', 'thinThick', 'triple'] as const;
export const CAPS = ['round', 'square', 'flat'] as const;
export const JOINS = ['bevel', 'miter', 'round'] as const;
export const ENDS = ['none', 'triangle', 'stealth', 'diamond', 'oval', 'arrow'] as const;
export const END_SIZES = ['small', 'medium', 'large'] as const;

export const PATTERN_LINE = 1;

export function readLine(props: ArtProps, context: LookContext): Line {
  const { lineWidth = 9525, lineDashing = 0, lineDashStyle, lineStyle = 0, lineEndCapStyle = 2, lineJoinStyle } = props;
  const color = withOpacity(colorOf('lineColor', props, context.scheme), props.lineOpacity);
  const media = props.lineType === PATTERN_LINE ? context.pictures.id(props.lineFillBlip) : undefined;
  const pattern = media === undefined ? undefined : patternFill(media, color, colorOf('lineBackColor', props, context.scheme), context);
  const head = readEnd(props.lineStartArrowhead, props.lineStartArrowWidth, props.lineStartArrowLength);
  const tail = readEnd(props.lineEndArrowhead, props.lineEndArrowWidth, props.lineEndArrowLength);
  const dash = lineDashStyle?.count ? readDashes(lineDashStyle) : DASHES[lineDashing];
  const cap = CAPS[lineEndCapStyle], join = lineJoinStyle === undefined ? undefined : JOINS[lineJoinStyle], compound = COMPOUNDS[lineStyle];
  return {
    fill: pattern?.type === 'pattern' ? pattern : { type: 'solid', color }, // other pictures cannot be on lines
    width: emu(lineWidth),
    ...(dash && dash !== 'solid' && { dash }), ...(cap && cap !== 'flat' && { cap }), ...(join && { join }),
    ...(join === 'miter' && { miterLimit: props.lineMiterLimit ?? 8 }), ...(compound && compound !== 'single' && { compound }),
    ...(props.fInsetPen && { align: 'inside' }), ...(head && { head }), ...(tail && { tail }),
  };
}

function readEnd(type = 0, width = 1, length = 1): LineEnd | undefined {
  const name = ENDS[type];
  return name && name !== 'none' ? { type: name, width: END_SIZES[width] ?? 'medium', length: END_SIZES[length] ?? 'medium' } : undefined;
}

function readDashes({ size, count, data }: ArtArray): number[] | undefined {
  if (size !== 4) return undefined;
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  return Array.from({ length: count & ~1 }, (_, i) => view.getUint32(i * 4, true));
}

// ---- shadows ----

export function readShadow(props: ArtProps, { scheme }: LookContext): Effects {
  const { shadowOffsetX = 25400, shadowOffsetY = 25400, shadowOriginX = 0, shadowOriginY = 0, shadowSoftness = 0 } = props;
  const color = withOpacity(colorOf('shadowColor', props, scheme), props.shadowOpacity);
  const shadow: Shadow = { color, blur: emu(shadowSoftness), ...distance(shadowOffsetX, shadowOffsetY) };
  return { outerShadow: { ...shadow, ...scales(props), align: ALIGNS[side(shadowOriginY)]![side(shadowOriginX)]!, rotateWithShape: false } };
}

export const ALIGNS = [['tl', 't', 'tr'], ['l', 'ctr', 'r'], ['bl', 'b', 'br']] as const;
const side = (origin: number): number => (origin < -0.25 ? 0 : origin > 0.25 ? 2 : 1);

function distance(x: number, y: number): { readonly distance: number; readonly direction: number } {
  const direction = (Math.atan2(y, x) * 180) / Math.PI;
  return { distance: round(emu(Math.hypot(x, y)), 100), direction: round((direction + 360) % 360, 100) };
}

// The matrix is a scale, and a slant that is given as angles in DrawingML.
function scales({ shadowScaleXToX: sx = 1, shadowScaleYToX: kx = 0, shadowScaleXToY: ky = 0, shadowScaleYToY: sy = 1 }: ArtProps): Partial<Shadow> {
  const angle = (slant: number, scale: number): number => round((Math.atan2(slant, scale || 1) * 180) / Math.PI, 100);
  return {
    ...(sx !== 1 && { scaleX: round(sx, 1000) }), ...(sy !== 1 && { scaleY: round(sy, 1000) }),
    ...(kx && { skewX: angle(kx, sy) }), ...(ky && { skewY: angle(ky, sx) }),
  };
}

const round = (value: number, by: number): number => Math.round(value * by) / by;
