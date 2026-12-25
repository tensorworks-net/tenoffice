// Shading as it is painted: a color, or a pattern of two mixed to the one that it looks like from afar.
import { BLACK, resolveColor, WHITE, type ColorContext, type Rgba } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import type { Shading } from '../../core/text/properties.ts';

// How much of a pattern is in the foreground's color (§17.18.78). Those of percent have it in their name.
const PATTERNS: Readonly<Record<string, number>> = {
  solid: 1, horzStripe: 0.5, vertStripe: 0.5, diagStripe: 0.5, reverseDiagStripe: 0.5, horzCross: 0.75, diagCross: 0.75,
  thinHorzStripe: 0.25, thinVertStripe: 0.25, thinDiagStripe: 0.25, thinReverseDiagStripe: 0.25, thinHorzCross: 0.4375, thinDiagCross: 0.4375,
};

// Undefined if nothing is painted.
export function shadingColor(shading: Shading | undefined, colors: ColorContext): Rgba | undefined {
  if (!shading || shading.pattern === 'nil') return undefined;
  const fill = shading.fill && !('auto' in shading.fill) ? resolveColor(shading.fill, colors) : undefined;
  const amount = shading.pattern === undefined ? 0 : entryOf(PATTERNS, shading.pattern) ?? (Number(/^pct(\d+)$/.exec(shading.pattern)?.[1] ?? 0) / 100);
  if (!amount) return fill;
  const color = shading.color && !('auto' in shading.color) ? resolveColor(shading.color, colors) : BLACK;
  if (amount === 1) return color;
  const mix = (at: 0 | 1 | 2): number => Math.round(color[at] * amount + (fill ?? WHITE)[at] * (1 - amount));
  return [mix(0), mix(1), mix(2), 1];
}
