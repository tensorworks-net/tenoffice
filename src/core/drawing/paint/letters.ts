// Letters that look like shapes, in drawings as in the text of a document (word/resolve/run.ts), where it comes by need.
import { solid, type Effect, type Paint, type Rect } from '../../paint/scene.ts';
import type { LineOfLetters, TextStyle } from '../../text/layout.ts';
import type { CharacterProps } from '../../text/properties.ts';
import type { Effects, Line } from '../model.ts';
import { innerEffects, outerEffects } from './effects.ts';
import type { PaintEnvironment } from './environment.ts';
import { fillPaint } from './fill.ts';
import { lineStroke } from './line.ts';

type Reflection = NonNullable<Effects['reflection']>;

// PowerPoint 2021 makes the effects of letters in a line smaller than the file says, and those of large ones larger: at 24 points half as
// large, at 72 as they are. What falls into letters is smaller still. Those of bent text are as the file says.
function madeFor(size: number, { outerShadow, innerShadow, glow, softEdge, blur, reflection }: Effects): Effects {
  const by = (size + 24) / 96, inside = by * 0.64;
  return {
    ...(outerShadow && { outerShadow: { ...outerShadow, blur: outerShadow.blur * by, distance: outerShadow.distance * by } }),
    ...(innerShadow && { innerShadow: { ...innerShadow, blur: innerShadow.blur * inside, distance: innerShadow.distance * inside } }),
    ...(glow && { glow: { ...glow, radius: glow.radius * by } }), ...(softEdge && { softEdge: { radius: softEdge.radius * by } }), ...(blur && { blur: { ...blur, radius: blur.radius * by } }),
    ...(reflection && { reflection: reflectionOf(size, { ...reflection, blur: reflection.blur * by }) }),
  };
}

// The further away it is the paler: at 4 points 0.9 of what the file says, at 8 points 0.82, whatever the size.
const reflectionOf = (size: number, reflection: Reflection): Reflection => {
  const { distance, startOpacity, endOpacity } = reflection, seen = 36 / (36 + distance);
  return { ...reflection, distance: (distance * size) / 18, startOpacity: startOpacity * seen, endOpacity: endOpacity * seen };
};

// It mirrors them at their baseline, also those that go below it, and what fades is almost as high as they are large. A shadow stands on
// the bottom of the line.
const MIRRORED = 0.97;
function effectsInLine(effects: Effects, size: number, place: Rect, { baseline, bottom }: LineOfLetters, environment: PaintEnvironment): readonly Effect[] {
  const { reflection, outerShadow, ...inner } = madeFor(size, effects), high = size * MIRRORED;
  return [
    ...innerEffects(inner, place, environment),
    ...(reflection ? outerEffects({ reflection }, { ...place, y: baseline - high, height: high }, environment) : []),
    ...(outerShadow ? outerEffects({ outerShadow }, { ...place, height: bottom - place.y }, environment) : []),
  ];
}

// Letters that are filled, outlined and lit like a shape. Without a box a gradient has its place with `fillAt` only. `size` is for those
// in drawings; the text of a Word document is lit in its own way.
export function letterLook(
  { fill, outline, effects }: Pick<CharacterProps, 'fill' | 'effects'> & { readonly outline?: Line | undefined }, box: Rect | undefined, environment: PaintEnvironment, size?: number,
): Pick<TextStyle, 'fillAt' | 'stroke' | 'effects'> & { readonly fill?: Paint } {
  const own = fill && (fill.type === 'none' ? solid([0, 0, 0, 0]) : fillPaint(fill, box ?? { x: 0, y: 0, width: 1, height: 1 }, environment));
  const stroke = outline && lineStroke(outline, environment, box);
  return {
    ...(own && { fill: own }), ...(stroke && { stroke }),
    ...(own && fill?.type === 'gradient' && { fillAt: (place: Rect) => fillPaint(fill, place, environment) ?? own }),
    ...(effects && { effects: (place: Rect, line?: LineOfLetters) => (line && size !== undefined ? effectsInLine(effects, size, place, line, environment)
      : [...innerEffects(effects, place, environment), ...outerEffects(effects, place, environment)]) }),
  };
}
export type LetterLook = typeof letterLook;
