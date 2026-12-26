// Letters that look like shapes, in drawings as in the text of a document (word/resolve/run.ts), where it comes by need.
import { solid, type Paint, type Rect } from '../../paint/scene.ts';
import type { TextStyle } from '../../text/layout.ts';
import type { CharacterProps } from '../../text/properties.ts';
import type { Line } from '../model.ts';
import { innerEffects, outerEffects } from './effects.ts';
import type { PaintEnvironment } from './environment.ts';
import { fillPaint } from './fill.ts';
import { lineStroke } from './line.ts';

// Letters that are filled, outlined and lit like a shape. Without a box a gradient has its place with `fillAt` only.
export function letterLook(
  { fill, outline, effects }: Pick<CharacterProps, 'fill' | 'effects'> & { readonly outline?: Line | undefined }, box: Rect | undefined, environment: PaintEnvironment,
): Pick<TextStyle, 'fillAt' | 'stroke' | 'effects'> & { readonly fill?: Paint } {
  const own = fill && (fill.type === 'none' ? solid([0, 0, 0, 0]) : fillPaint(fill, box ?? { x: 0, y: 0, width: 1, height: 1 }, environment));
  const stroke = outline && lineStroke(outline, environment, box);
  return {
    ...(own && { fill: own }), ...(stroke && { stroke }),
    ...(own && fill?.type === 'gradient' && { fillAt: (place: Rect) => fillPaint(fill, place, environment) ?? own }),
    ...(effects && { effects: (place: Rect) => [...innerEffects(effects, place, environment), ...outerEffects(effects, place, environment)] }),
  };
}
export type LetterLook = typeof letterLook;
