// What shapes take from the theme by their style is said outright here, for OpenDocument has no such styles.
import type { Color } from '../color.ts';
import type { Effects, Fill, Line, ShapeLook } from '../drawing/model.ts';
import { fontOf, overStyle } from '../drawing/paint/look.ts';
import type { Theme } from '../drawing/theme.ts';
import type { CharacterProps } from '../text/properties.ts';

// The color of the style in place of 'phClr', wherever it is.
const recolored = <T>(value: T, color: Color): T => {
  if (Array.isArray(value)) return value.map((one) => recolored<unknown>(one, color)) as T;
  if (typeof value !== 'object' || value === null) return value;
  if ('theme' in value && value.theme === 'phClr') {
    const { changes = [] } = value as Color, all = [...(color.changes ?? []), ...changes];
    return { ...color, ...(all.length && { changes: all }) } as T;
  }
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, recolored<unknown>(inner, color)])) as T;
};

export const fillFrom = (fill: Fill | undefined, color?: Color): Fill | undefined => (fill && color ? recolored(fill, color) : fill);

export interface PlainLook { readonly fill?: Fill; readonly line?: Line; readonly effects?: Effects; readonly scene3d?: string; readonly text: CharacterProps }

export function plainLook({ style, fill, line, effects, scene3d }: ShapeLook, theme: Theme | undefined): PlainLook {
  const taken = <T>(value: T | undefined, color: Color | undefined): T | undefined => (value && color ? recolored(value, color) : value);
  const from = style?.fill && (style.fill.index > 1000 ? theme?.backgrounds[style.fill.index - 1001] : theme?.fills[style.fill.index - 1]);
  const styleFill = taken(from, style?.fill?.color), styleLine = taken(style?.line && theme?.lines[style.line.index - 1], style?.line?.color);
  const styleEffects = taken(style?.effect && theme?.effects[style.effect.index - 1], style?.effect?.color);
  const shown = { fill: overStyle(fill, styleFill), line: styleLine || line ? { ...styleLine, ...line } : undefined, effects: effects ?? styleEffects, scene3d: scene3d ?? styleEffects?.scene3d };
  return {
    ...(shown.fill && { fill: shown.fill }), ...(shown.line && { line: shown.line }), ...(shown.effects && { effects: shown.effects }), ...(shown.scene3d && { scene3d: shown.scene3d }),
    text: style?.font ? { ...fontOf(style.font.role), ...(style.font.color && { color: style.font.color }) } : {},
  };
}
