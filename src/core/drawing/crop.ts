// Fractions of a picture, as the files count them. Nothing cut off means no crop in the model.
import type { Insets } from './model.ts';

const SIDES = ['left', 'top', 'right', 'bottom'] as const;
const share = (value: number): number => Math.round(value * 100_000) / 100_000 || 0;

export const tidyCrop = (crop: Insets): Insets | undefined => {
  const rounded = Object.fromEntries(SIDES.map((side) => [side, share(crop[side])])) as unknown as Insets;
  return SIDES.some((side) => rounded[side]) ? rounded : undefined;
};

// What has to be cut off a picture, or left free around it, for it to fill a frame, or to be in it as a whole, undistorted.
export function cropToFit(picture: { readonly width: number; readonly height: number }, frame: { readonly width: number; readonly height: number }, how: 'fill' | 'fit'): Insets | undefined {
  if (!picture.width || !picture.height || !frame.width || !frame.height) return undefined;
  const scale = Math[how === 'fill' ? 'max' : 'min'](frame.width / picture.width, frame.height / picture.height);
  const x = (1 - frame.width / (picture.width * scale)) / 2, y = (1 - frame.height / (picture.height * scale)) / 2;
  return tidyCrop({ left: x, right: x, top: y, bottom: y });
}
