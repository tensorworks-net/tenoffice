// The changes that documents make to the colors of a picture, on its pixels.
import type { ImageFilter } from './scene.ts';
import { convolve, median } from './neighborhood.ts';

type Pixels = Uint8ClampedArray | Uint8Array;
type Change = (pixels: Pixels, at: number) => void;

// Changes red, green, blue, alpha in place; alpha is not multiplied in.
export function filterPixels(pixels: Pixels, filters: readonly ImageFilter[], width = pixels.length / 4): void {
  for (const filter of filters) {
    if (filter.type === 'median') median(pixels, width);
    else if (filter.type === 'convolve') convolve(pixels, width, filter.kernel);
    else if (filter.type === 'luminance') {
      const table = luminanceTable(filter);
      for (let i = 0; i < pixels.length; i += 4) {
        pixels[i] = table[pixels[i]!]!;
        pixels[i + 1] = table[pixels[i + 1]!]!;
        pixels[i + 2] = table[pixels[i + 2]!]!;
      }
    } else {
      const change = changeOf(filter);
      for (let at = 0; at < pixels.length; at += 4) change(pixels, at);
    }
  }
}

// What red, green and blue have of the lightness, in gray pictures, black and white ones and those of two colors: as measured in PowerPoint's.
export const LUMA = [0.2126, 0.7152, 0.0722] as const;
const luma = (pixels: Pixels, at: number): number => LUMA[0] * pixels[at]! + LUMA[1] * pixels[at + 1]! + LUMA[2] * pixels[at + 2]!;
const clamp = (value: number): number => (value < 0 ? 0 : value > 255 ? 255 : value);

function changeOf(filter: Exclude<ImageFilter, { type: 'median' | 'convolve' | 'luminance' }>): Change {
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

// Contrast turns the line from black to white about its middle, up to a step at 1. Brightness moves the line, half of it
// before it is turned and half after. So say PowerPoint's thumbnails: with a brightness of 0.72 and a contrast of -0.48 the
// gray 56 becomes 230, and all from 104 is white; with 0.2 and -0.2, 24 becomes 91 and 152 becomes 192.
export function luminance(brightness: number, contrast: number): { readonly slope: number; readonly offset: number } {
  const slope = contrast >= 1 ? 255 : contrast > 0 ? 1 / (1 - contrast) : 1 + Math.max(-1, contrast), half = Math.max(-1, Math.min(1, brightness)) / 2;
  return { slope, offset: 0.5 + half + (half - 0.5) * slope };
}

function luminanceTable({ brightness, contrast, gamma = 1, truncate }: Extract<ImageFilter, { type: 'luminance' }>): Uint8Array {
  const { slope, offset } = luminance(brightness, contrast);
  const round = truncate ? Math.floor : Math.round;
  return Uint8Array.from({ length: 256 }, (_, value) => {
    const level = round(clamp(value * slope + offset * 255));
    return gamma === 1 || !(gamma > 0) ? level : round(255 * (level / 255) ** (1 / gamma));
  });
}
