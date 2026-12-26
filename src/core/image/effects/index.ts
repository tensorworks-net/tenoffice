// The effects that Office computes into pictures. All of it takes a while for a photograph: about a second for ten million pixels and
// a simple correction, some for an artistic effect, so it is best done in a worker, and for a preview on a small picture.
import type { PictureEffect } from '../../drawing/model.ts';
import type { Raster } from '../raster.ts';
import { artistic } from './artistic.ts';
import { withBrightness, withSaturation, withSharpness, withTemperature } from './corrections.ts';

export { withoutBackground } from './background.ts';

// One after the other. What we do not know changes nothing.
export function applyEffects(image: Raster, effects: readonly PictureEffect[]): Raster {
  return effects.reduce((now, effect) => {
    if (effect.hidden) return now;
    switch (effect.type) {
      case 'light': return withBrightness(now, effect.brightness, effect.contrast);
      case 'temperature': return withTemperature(now, effect.kelvin);
      case 'saturation': return withSaturation(now, effect.amount);
      case 'sharpness': return withSharpness(now, effect.amount);
      case 'artistic': return artistic(now, effect.name, effect.amount, effect.transparency);
      case 'other': return now;
    }
  }, image);
}
