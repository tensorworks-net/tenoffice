// The shadow that text could have before it had effects. The files only say that there is one: its color was up to
// PowerPoint, which had it stand out against the background as well as against the text.
import { luminance, parseRgb, type Color } from '../../core/color.ts';
import type { Effects } from '../../core/drawing/model.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { SCHEME } from './names.ts';
import type { Scheme } from './scheme.ts';

const shadow = (rgb: string): Effects => ({ outerShadow: { color: { rgb }, blur: 3, distance: 3, direction: 45, align: 'tl' } });

// What is read; `shadowed` and `shadowOn` give it its color.
export const TEXT_SHADOW = shadow('000000');
const ON_LIGHT = shadow('C0C0C0'), OF_BLACK = shadow('FFFFFF'), ALL = [TEXT_SHADOW, ON_LIGHT, OF_BLACK].map((effects) => JSON.stringify(effects));
const WHITE = 0.9;

export const isTextShadow = (effects: Effects): boolean => ALL.includes(JSON.stringify(effects));

// The colors are those that PowerPoint gives to such text in the .pptx files that it makes of old ones.
export function shadowOn(scheme: Scheme, color: Color | undefined): Effects {
  const rgb = !color ? scheme[1] : 'rgb' in color ? color.rgb : 'theme' in color ? scheme[SCHEME.findIndex((name) => name === color.theme)] : undefined;
  const [background = 1, others = 0, text = 0] = [scheme[0], scheme[1], rgb].map((value) => (value === undefined ? undefined : luminance(parseRgb(value))));
  if (background < others) return text === 0 ? OF_BLACK : TEXT_SHADOW;
  return text > WHITE ? TEXT_SHADOW : ON_LIGHT;
}

// The properties of a run whose text looks like `under` where they say nothing: another color may need another shadow.
export function shadowed(own: CharacterProps, under: CharacterProps, scheme: Scheme): CharacterProps {
  const effects = own.effects ?? under.effects;
  if (effects !== TEXT_SHADOW || (!own.effects && !own.color)) return own;
  const found = shadowOn(scheme, own.color ?? under.color);
  return !own.effects && found === shadowOn(scheme, under.color) ? own : { ...own, effects: found };
}
