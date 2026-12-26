// The shadow that text could have before it had effects. The files only say that there is one: its color was up to
// PowerPoint, which had it stand out against the background as well as against the text.
import type { Color } from '../../core/color.ts';
import type { Effects, ListStyle } from '../../core/drawing/model.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { SCHEME } from './names.ts';
import type { Scheme } from './scheme.ts';

const shadow = (rgb: string): Effects => ({ outerShadow: { color: { rgb }, blur: 3, distance: 3, direction: 45, align: 'tl' } });
const WHITE = 'FFFFFF', BLACK = '000000', GRAY = 'C0C0C0', USUAL = [BLACK, GRAY, WHITE].map((rgb) => JSON.stringify(shadow(rgb)));

// What is read; `shadowed` and `shadowOn` give it its color.
export const TEXT_SHADOW = shadow(BLACK);

export const isTextShadow = (effects: Effects): boolean => USUAL.includes(JSON.stringify(effects));

// `scheme` has the color of the background that is there (`schemeOn`). This is what PowerPoint 2021 writes into .pptx files for text in
// 6 colors on 8 backgrounds, with 7 colors for shadows in the scheme: it takes that one for white text on black alone.
function colorOn([background, usual, own = BLACK, ...rest]: Scheme, color: Color | undefined): string {
  const text = !color ? usual : 'rgb' in color ? color.rgb : 'theme' in color ? [background, usual, own, ...rest][SCHEME.findIndex((name) => name === color.theme)] : undefined;
  if (background === WHITE) return GRAY;
  if (background === BLACK) return text === WHITE ? own : WHITE;
  return text === BLACK ? WHITE : BLACK;
}
export const shadowOn = (scheme: Scheme, color: Color | undefined): Effects => shadow(colorOn(scheme, color));

// A style that comes with colors for shadows, from the DrawingML in the file, with those that are right here.
export const relit = (style: ListStyle, scheme: Scheme): ListStyle => ({ ...style, levels: style.levels.map((level) => {
  const { effects, color } = level.character ?? {};
  return effects && isTextShadow(effects) ? { ...level, character: { ...level.character, effects: shadowOn(scheme, color) } } : level;
}) });

// The properties of a run whose text looks like `under` where they say nothing: another color may need another shadow.
export function shadowed(own: CharacterProps, under: CharacterProps, scheme: Scheme): CharacterProps {
  const effects = own.effects ?? under.effects;
  if (effects !== TEXT_SHADOW || (!own.effects && !own.color)) return own;
  const found = colorOn(scheme, own.color ?? under.color);
  return !own.effects && found === colorOn(scheme, under.color) ? own : { ...own, effects: shadow(found) };
}
