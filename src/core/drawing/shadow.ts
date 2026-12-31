// The twenty shadows of the old Office toolbar. The direction and distance in the file already include the offset
// chosen by the button. The remaining differences are the projection and, for three buttons, a second shadow.
import type { Shadow } from './model.ts';

// As measured in PowerPoint, the top is shifted sideways by sin(60°) times the height, with the base fixed.
const SLANT = Math.atan(Math.sqrt(3) / 2) * 180 / Math.PI;

function projection(preset: number): Partial<Shadow> | undefined {
  switch (preset) {
    case 3: case 11: return { scaleY: 0.5, skewX: SLANT };
    case 4: case 12: return { scaleY: 0.5, skewX: -SLANT };
    case 7: case 15: return { scaleY: -0.5, skewX: SLANT };
    case 8: case 16: return { scaleY: -0.5, skewX: -SLANT };
    case 9: return { scaleX: 0.75, scaleY: 0.75, align: 'tl' };
    case 10: return { scaleX: 1.25, scaleY: 1.25, align: 'br' };
    case 19: return { scaleY: 0.5 };
    case 20: return { scaleY: -1 };
    default: return undefined;
  }
}

export const validPreset = (n: number | undefined): n is number => n !== undefined && Number.isInteger(n) && n >= 1 && n <= 20;

// A preset has no fields for a custom blur or projection. If one was added, write the full projection instead.
export function presetOf({ preset, blur, scaleX, scaleY, skewX, skewY, align, rotateWithShape }: Shadow): number | undefined {
  return validPreset(preset) && !blur && scaleX === undefined && scaleY === undefined && skewX === undefined && skewY === undefined
    && align === undefined && rotateWithShape === undefined ? preset : undefined;
}

// Preset shadows stay upright, even on a flipped or rotated shape. Explicit changes take precedence.
export const expandedShadow = (shadow: Shadow): Shadow => validPreset(shadow.preset)
  ? { rotateWithShape: false, ...projection(shadow.preset), ...shadow } : shadow;

// Offset of the lighter shadow in units of the first one's offset.
export const secondShadow = ({ preset }: Shadow): number => preset === 13 ? 2 : preset === 17 || preset === 18 ? -1 : 0;
