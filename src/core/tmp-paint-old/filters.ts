// The changes that documents make to the colors of a picture, on its pixels.
import type { ImageFilter } from './scene.ts';

type Pixels = Uint8ClampedArray | Uint8Array;
type Change = (pixels: Pixels, at: number) => void;

// Changes red, green, blue, alpha in place; alpha is not multiplied in.
export function filterPixels(pixels: Pixels, filters: readonly ImageFilter[]): void {
  for (const change of filters.map(changeOf)) for (let at = 0; at < pixels.length; at += 4) change(pixels, at);
}

const luma = (pixels: Pixels, at: number): number => 0.299 * pixels[at]! + 0.587 * pixels[at + 1]! + 0.114 * pixels[at + 2]!;
const clamp = (value: number): number => (value < 0 ? 0 : value > 255 ? 255 : value);

function changeOf(filter: ImageFilter): Change {
  switch (filter.type) {
    case 'grayscale': return (pixels, at) => {
      pixels[at] = pixels[at + 1] = pixels[at + 2] = luma(pixels, at);
    };
    case 'threshold': return (pixels, at) => {
      pixels[at] = pixels[at + 1] = pixels[at + 2] = luma(pixels, at) >= filter.at * 255 ? 255 : 0;
    };
    case 'duotone': return (pixels, at) => {
      const light = luma(pixels, at) / 255;
      for (let i = 0; i < 3; i++) pixels[at + i] = filter.dark[i]! + (filter.light[i]! - filter.dark[i]!) * light;
    };
    case 'luminance': {
      const table = luminanceTable(filter.brightness, filter.contrast);
      return (pixels, at) => {
        for (let i = 0; i < 3; i++) pixels[at + i] = table[pixels[at + i]!]!;
      };
    }
    case 'recolor': {                      // one color, give or take what a JPEG makes of it, becomes another
      const { from, to } = filter;
      return (pixels, at) => {
        if (from.every((value, i) => i === 3 || Math.abs(pixels[at + i]! - value) <= RECOLOR_TOLERANCE)) {
          pixels.set([to[0], to[1], to[2], pixels[at + 3]! * to[3]], at);
        }
      };
    }
  }
}

const RECOLOR_TOLERANCE = 9;

// Contrast turns the line from black to white about its middle, up to a step at 1; brightness then takes all of it nearer to
// white or black. In PowerPoint black becomes 205 with a brightness of 0.7 and a contrast of -0.7.
export function luminance(brightness: number, contrast: number): { readonly slope: number; readonly offset: number } {
  const slope = contrast >= 1 ? 255 : contrast > 0 ? 1 / (1 - contrast) : 1 + Math.max(-1, contrast);
  const rest = 1 - Math.min(1, Math.abs(brightness));
  return { slope: slope * rest, offset: (0.5 - 0.5 * slope) * rest + Math.max(0, Math.min(1, brightness)) };
}

function luminanceTable(brightness: number, contrast: number): Uint8Array {
  const { slope, offset } = luminance(brightness, contrast);
  return Uint8Array.from({ length: 256 }, (_, value) => Math.round(clamp(value * slope + offset * 255)));
}
