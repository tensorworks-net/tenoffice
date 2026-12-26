// The effects that Office computes into pictures. For a photograph of ten million pixels brightness and colors take well under a second,
// sharpness and most artistic effects some seconds, Cutout twenty: best done in a worker, and for a preview on a small picture.
import type { PictureEffect } from '../../drawing/model.ts';
import type { Raster } from '../raster.ts';
import { artistic } from './artistic.ts';
import { withoutBackground } from './background.ts';
import { withBrightness, withSaturation, withSharpness, withTemperature } from './corrections.ts';

export { boxOf, withoutBackground } from './background.ts';

// One after the other. What we do not know changes nothing. A background that Office has removed better than we can stays as it is in
// `cut`, the picture with it removed.
export function applyEffects(image: Raster, effects: readonly PictureEffect[], cut?: Raster): Raster {
  return effects.reduce((now, effect) => {
    if (effect.hidden) return now;
    switch (effect.type) {
      case 'light': return withBrightness(now, effect.brightness, effect.contrast);
      case 'temperature': return withTemperature(now, effect.kelvin);
      case 'saturation': return withSaturation(now, effect.amount);
      case 'sharpness': return withSharpness(now, effect.amount);
      case 'artistic': return artistic(now, effect.name, effect.amount, effect.transparency);
      case 'background': return cut && cut.width === image.width && cut.height === image.height ? { ...now, data: now.data.map((value, i) => ((i & 3) === 3 ? cut.data[i]! : value)) } : withoutBackground(now, effect) ?? now;
      case 'other': return now;
    }
  }, image);
}
