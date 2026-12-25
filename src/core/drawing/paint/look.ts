// What a shape looks like in the end: its own fill, line and effects over those that its style takes from the theme.
import { resolveColor, type Rgba } from '../../color.ts';
import { entryOf } from '../../entries.ts';
import type { Effects, Fill, Line, ShapeLook, StyleReference } from '../model.ts';
import type { CharacterProps } from '../../text/properties.ts';
import { withPlaceholder, type DrawingEnvironment, type PaintEnvironment } from './environment.ts';

// Each part with the environment to paint it in: 'phClr' in the theme's looks is the color the style gives.
export interface ResolvedLook {
  readonly fill?: Styled<Fill>;
  readonly line?: Styled<Line>;
  readonly effects?: Styled<Effects>;
  readonly scene3d?: string;
  readonly text: CharacterProps;           // the style's font and color
}
export interface Styled<T, E extends PaintEnvironment = DrawingEnvironment> {
  readonly value: T;
  readonly environment: E;
}

// Counted as files do: from 1, and from 1001 for the fills of backgrounds.
export const themeFill = ({ index }: StyleReference, { theme }: Pick<DrawingEnvironment, 'theme'>): Fill | undefined => (index > 1000 ? theme?.backgrounds[index - 1001] : theme?.fills[index - 1]);

export const forReference = <E extends PaintEnvironment>(reference: StyleReference | undefined, environment: E): E =>
  withPlaceholder(environment, reference?.color && resolveColor(reference.color, environment.colors));

// A shape's own fill, or else its style's. A gradient that names no colors has those of the style, and goes its own way.
export function overStyle(fill: Fill | undefined, styleFill: Fill | undefined): Fill | undefined {
  if (fill?.type !== 'gradient' || fill.stops.length || !styleFill) return fill ?? styleFill;
  return styleFill.type === 'gradient' ? { ...styleFill, ...fill, stops: styleFill.stops } : styleFill;
}

export function resolveLook({ style, fill, line, effects, scene3d }: ShapeLook, environment: DrawingEnvironment): ResolvedLook {
  const { theme } = environment;
  const styleFill = style?.fill && themeFill(style.fill, environment), styleLine = style?.line && theme?.lines[style.line.index - 1];
  const styleEffects = style?.effect && theme?.effects[style.effect.index - 1], depth = scene3d ?? styleEffects?.scene3d;
  const filled = overStyle(fill, styleFill);
  const { extra: _, ...own } = line ?? {}, merged = styleLine || line ? { ...styleLine, ...own } : undefined;
  return {
    ...(filled && { fill: { value: filled, environment: filled === fill ? environment : forReference(style?.fill, environment) } }),
    ...(merged && { line: { value: merged, environment: line?.fill ? environment : forReference(style?.line, environment) } }),
    ...(effects ? { effects: { value: effects, environment } } : styleEffects && { effects: { value: styleEffects, environment: forReference(style.effect, environment) } }),
    ...(depth && { scene3d: depth }),
    text: style?.font ? { ...fontOf(style.font.role), ...(style.font.color && { color: style.font.color }) } : {},
  };
}

export const fontOf = (role: 'major' | 'minor' | 'none' | undefined): CharacterProps =>
  (role === 'major' || role === 'minor' ? { font: role === 'major' ? { latin: '+mj-lt', eastAsian: '+mj-ea', complex: '+mj-cs' } : { latin: '+mn-lt', eastAsian: '+mn-ea', complex: '+mn-cs' } } : {});

// Parts of some shapes are lighter or darker than the rest: the side of a cube, the inside of a scroll.
const SHADES: Readonly<Record<string, readonly [toward: number, share: number]>> = { lighten: [255, 0.4], lightenLess: [255, 0.2], darken: [0, 0.4], darkenLess: [0, 0.2] };

export function shadeColor([red, green, blue, alpha]: Rgba, mode: string): Rgba {
  const [toward, share] = entryOf(SHADES, mode) ?? [0, 0];
  const mix = (value: number): number => value + (toward - value) * share;
  return [mix(red), mix(green), mix(blue), alpha];
}
