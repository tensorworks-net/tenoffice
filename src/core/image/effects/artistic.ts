// The artistic effects of Office 2010, after its own pictures of them in [MS-ODRAWXML] 2.3.3: the same look, not the same pixels. Each
// has one number, in Office's own scale; `most` is its end.
import type { Raster } from '../raster.ts';
import { withSaturation } from './corrections.ts';
import { blur, blurred, chance, clamp, each, grayOf, grayscale, hills, luma, patches, planeOf, relief, sameSize, smeared, steepness, type Plane } from './pixels.ts';

export interface Artistic {
  readonly name: string;                   // as Office's gallery calls it
  readonly amount?: { readonly attribute: string; readonly most: number; readonly usual: number };
  readonly transparency: number;           // how much of the picture is seen through it, if nothing is said
  readonly paint: (image: Raster, amount: number) => Raster;
}

const steeper = (value: number, slope: number, middle = 0.5): number => clamp(middle + (value - middle) * slope);

// Pixels taken from beside where they are.
function moved(image: Raster, from: (x: number, y: number) => readonly [number, number]): Raster {
  const { width, height, data } = image, result = sameSize(image);
  for (let y = 0, at = 0; y < height; y++) for (let x = 0; x < width; x++, at += 4) {
    const [u, v] = from(x, y), other = 4 * (clamp(Math.round(v), 0, height - 1) * width + clamp(Math.round(u), 0, width - 1));
    for (let k = 0; k < 4; k++) result.data[at + k] = data[other + k]!;
  }
  return result;
}

// Threads that go over and under each other: how high they are, 0–1.
const weave = ({ width, height }: Raster, size: number): Plane => planeOf(width, height, (x, y) => {
  const column = Math.floor(x / size), row = Math.floor(y / size), over = (column + row) % 2 === 0, share = over ? (x / size) % 1 : (y / size) % 1;
  return Math.sin(Math.PI * share) * (0.75 + 0.25 * hills(x, y, size * 2)) * (over ? 1 : 0.8);
});

const lit = (image: Raster, height: Plane, strength: number, reach = 1): Raster => {
  const light = relief(height, reach);
  return each(image, (value, _k, i) => value * (1 + strength * light.data[i]!) + 0.25 * strength * light.data[i]!);
};

// Slanted lines of a pencil or chalk: how much of it stays on the paper there, 0–1.
const hatching = ({ width, height }: Raster, breadth: number, length: number, seed = 0): Plane => planeOf(width, height, (x, y) => {
  const across = (x + y) * Math.SQRT1_2, down = (x - y) * Math.SQRT1_2;
  return 0.65 * hills(across, down / (length / breadth), breadth, seed) + 0.35 * chance(x, y, seed + 1);
});

export const ARTISTIC = {
  artisticMarker: { name: 'Marker', amount: { attribute: 'size', most: 100, usual: 97 }, transparency: 0, paint(image, size) {
    const flat = patches(image, 1), edges = steepness(blur(grayOf(flat), 0.8)), lines = hatching(image, 1 + size / 60, 14);
    return each(flat, (value, _k, i) => steeper(value, 1.12, 0.58) * (1 - 0.6 * edges.data[i]!) * (0.94 + 0.12 * lines.data[i]!));
  } },
  artisticPencilGrayscale: { name: 'Pencil Grayscale', amount: { attribute: 'pencilSize', most: 100, usual: 27 }, transparency: 0, paint(image, size) {
    const gray = blur(grayOf(patches(image, 1 + size / 50)), 0.4 + size / 60), around = blur(gray, 1.5 + size / 14), grain = hatching(image, 1.5, 8), much = clamp(size / 25, 0.35, 1);
    return grayscale(planeOf(image.width, image.height, (_x, _y, i) => {
      const drawn = clamp(gray.data[i]! / Math.max(0.05, around.data[i]!)) ** (1 + 3 * much), tone = 1 - much * (1 - clamp(1.5 * gray.data[i]! + 0.05));
      return Math.min(1, drawn * tone + 0.06) - (1 - gray.data[i]!) * 0.45 * (grain.data[i]! - 0.4);
    }), image);
  } },
  artisticPencilSketch: { name: 'Pencil Sketch', amount: { attribute: 'pressure', most: 100, usual: 22 }, transparency: 0, paint(image, pressure) {
    const gray = blur(grayOf(image), 0.7), paper = hatching(image, 1.8, 5, 7), firm = (pressure / 100) ** 0.35;
    return grayscale(planeOf(image.width, image.height, (_x, _y, i) => 1 - steeper(1 - 1.15 * gray.data[i]! - 0.9 * paper.data[i]! + 0.5 * firm - 0.18, 2.6, 0.4)), image);
  } },
  artisticLineDrawing: { name: 'Line Drawing', amount: { attribute: 'pencilSize', most: 100, usual: 0 }, transparency: 0.25, paint(image, size) {
    const breadth = 1.5 + size / 40, drawn = smeared(image, 3 + size / 2, breadth), lines = hatching(image, breadth, 12 + size), around = blurred(drawn, 3);
    return each(withSaturation(drawn, 1.2), (value, k, i) => value + 0.6 * (value - around.data[4 * i + k]! / 255) + 0.3 * (lines.data[i]! - 0.3));
  } },
  artisticChalkSketch: { name: 'Chalk Sketch', amount: { attribute: 'pressure', most: 4, usual: 0 }, transparency: 0, paint(image, pressure) {
    const chalk = grayOf(patches(smeared(image, 13, 2.5), 1)), lines = hatching(image, 2, 20), slope = 0.9 + Math.max(0, pressure - 1) * 1.3;
    return grayscale(planeOf(image.width, image.height, (_x, _y, i) => steeper(chalk.data[i]! + 0.18 * (lines.data[i]! - 0.45), slope, 0.4)), image);
  } },
  artisticPaintStrokes: { name: 'Paint Strokes', amount: { attribute: 'intensity', most: 10, usual: 5 }, transparency: 0, paint(image, intensity) {
    const strokes = patches(smeared(image, 7, 3), 2), dark = intensity * 0.055;
    return each(strokes, (value, _k, i) => value * (1 + 0.1 * intensity / 10) - dark * (1 - clamp(1.4 * luma(strokes, 4 * i))));
  } },
  artisticPaintBrush: { name: 'Paint Brush', amount: { attribute: 'brushSize', most: 10, usual: 2 }, transparency: 0, paint(image, size) {
    return each(patches(image, 1 + size / 6, 1 + Math.round(size / 5)), (value) => steeper(value, 1.12, 0.48));
  } },
  artisticGlowDiffused: { name: 'Glow Diffused', amount: { attribute: 'intensity', most: 10, usual: 5 }, transparency: 0, paint(image, intensity) {
    const gray = grayOf(image), glow = blur(planeOf(image.width, image.height, (_x, _y, i) => clamp((gray.data[i]! - 0.5) * 2.2)), 2 + intensity * 0.7), strong = intensity && 0.5 + intensity * 0.16;
    return each(image, (value, _k, i) => { const own = value + (gray.data[i]! - value) * 0.25; return 1 - (1 - own) * (1 - clamp(strong * glow.data[i]! * (0.8 + 0.4 * chance(i, 3)))); });
  } },
  artisticBlur: { name: 'Blur', amount: { attribute: 'radius', most: 100, usual: 10 }, transparency: 0, paint: (image, radius) => blurred(image, 0.56 * radius) },
  artisticLightScreen: { name: 'Light Screen', amount: { attribute: 'gridSize', most: 10, usual: 4 }, transparency: 0, paint(image, grid) {
    const size = 7 + 1.9 * grid, { width, height } = image, edge = Math.max(1, size * 0.14), soft = blurred(image, size / 4);
    const middles = moved(soft, (x, y) => [(Math.floor(x / size) + 0.5) * size, (Math.floor(y / size) + 0.5) * size]), light = planeOf(width, height, (x, y) => {
      const u = x % size, v = y % size, high = Math.min(u, v), low = size - Math.max(u, v);
      return low < edge * 0.45 ? -0.5 : high < edge ? 0.3 : low < edge ? -0.16 : 0.06;
    });
    return each(middles, (value, _k, i) => value * 1.12 + 0.1 + light.data[i]! * (0.5 + 0.5 * value));
  } },
  artisticWatercolorSponge: { name: 'Watercolor Sponge', amount: { attribute: 'brushSize', most: 10, usual: 2 }, transparency: 0, paint(image, size) {
    const flat = patches(image, 2 + size / 9, 2 + Math.round(size / 2.5)), spots = planeOf(image.width, image.height, (x, y) => hills(x, y, 9 + size) - 0.5);
    return each(flat, (value, _k, i) => value + 0.09 * spots.data[i]!);
  } },
  artisticFilmGrain: { name: 'Film Grain', amount: { attribute: 'grainSize', most: 100, usual: 40 }, transparency: 0, paint(image, size) {
    const { width } = image, wide = 1 + size / 90, strong = 0.6 * (size / 100) ** 1.7;
    return each(image, (value, k, i) => value + strong * (hills(i % width, Math.floor(i / width), wide, k + 1) - 0.5) * (0.6 + 0.8 * (1 - Math.abs(2 * value - 1))));
  } },
  artisticMosiaicBubbles: { name: 'Mosaic Bubbles', amount: { attribute: 'pressure', most: 100, usual: 14 }, transparency: 0, paint(image, pressure) {
    const size = 3.4, half = size / 2, place = (x: number, y: number): readonly [number, number] => { const row = Math.floor(y / size); return [Math.floor((x + (row % 2) * half) / size) * size - (row % 2) * half + half, row * size + half]; };
    const drops = moved(blurred(image, 0.8), place), dark = 0.2 * pressure / 100;
    const ball = planeOf(image.width, image.height, (x, y) => { const [u, v] = place(x, y); return 1 - Math.min(1, Math.hypot(x - u + 0.8, y - v + 0.8) / (half * 1.25)) ** 2; });
    return each(drops, (value, _k, i) => steeper((value * (1 - 0.6 * dark) + (0.12 + dark) * (value + 0.15) * (ball.data[i]! - 0.35)) * 1.05, 1 + dark));
  } },
  artisticGlass: { name: 'Glass', amount: { attribute: 'scaling', most: 100, usual: 34 }, transparency: 0, paint(image, scaling) {
    const size = 4 + scaling / 25, far = 8;
    return moved(image, (x, y) => [x + far * 2 * (hills(x, y, size, 1) - 0.5), y + far * 2 * (hills(x, y, size, 2) - 0.5)]);
  } },
  artisticCement: { name: 'Cement', amount: { attribute: 'crackSpacing', most: 100, usual: 24 }, transparency: 0, paint(image, spacing) {
    const gray = blur(grayOf(image), 1), size = 4 + spacing / 9, rough = clamp(1.1 - spacing / 110, 0.25, 1) * Math.min(1, spacing / 10);
    const cracks = planeOf(image.width, image.height, (x, y, i) => gray.data[i]! - 0.3 * rough * clamp(1 - Math.abs(hills(x, y, size, 5) - 0.5) * 9));
    return each(lit(image, blur(cracks, 0.7), 1.8, 1), (value) => steeper(value, 1.2, 0.45));
  } },
  artisticTexturizer: { name: 'Texturizer', amount: { attribute: 'scaling', most: 100, usual: 34 }, transparency: 0, paint: (image, scaling) => lit(image, weave(image, 3 + scaling / 22), 0.24) },
  artisticCrisscrossEtching: { name: 'Crisscross Etching', amount: { attribute: 'pressure', most: 100, usual: 30 }, transparency: 0.75, paint(image, pressure) {
    const strong = 0.5 + pressure / 60, one = hatching(image, 1.4, 16, 3), other = moved(grayscale(one, image), (x, y) => [image.width - 1 - x, y]), edges = steepness(grayOf(image));
    return each(image, (value, _k, i) => value + strong * (Math.max(one.data[i]!, luma(other, 4 * i)) - 0.45) * (1 - 0.7 * value) + 0.12 - 0.4 * edges.data[i]!);
  } },
  artisticPastelsSmooth: { name: 'Pastels Smooth', amount: { attribute: 'scaling', most: 100, usual: 34 }, transparency: 0, paint(image, scaling) {
    const drawn = smeared(image, 14, 2.5);
    return each(lit(drawn, weave(image, 3 + scaling / 25), 0.42), (value) => steeper(value, 1.35, 0.42));
  } },
  artisticPlasticWrap: { name: 'Plastic Wrap', amount: { attribute: 'smoothness', most: 10, usual: 5 }, transparency: 0, paint(image, smoothness) {
    const folds = blur(grayOf(image), 1 + smoothness * 0.75), slope = relief(folds, 2), rate = 14 + 2 * smoothness, strong = 0.15 + 0.05 * smoothness;
    return each(image, (value, _k, i) => { const shine = Math.max(0, Math.cos(folds.data[i]! * rate)) ** 3 * clamp(Math.abs(slope.data[i]!) * 16) + clamp(slope.data[i]! * 1.5); return value + strong * shine * (1 - 0.5 * value) - 0.03 * smoothness * value * shine; });
  } },
  artisticCutout: { name: 'Cutout', amount: { attribute: 'numberOfShades', most: 6, usual: 2 }, transparency: 0, paint(image, shades) {
    const flat = patches(blurred(image, 1), 3, 4), hue = blurred(flat, 8), steps = 2 + 1.5 * shades, soft = blur(grayOf(flat), 1.2);
    return each(patches(each(flat, (value, k, i) => {
      const light = soft.data[i]!, level = (Math.floor(Math.min(0.999, light) * steps) + 0.5) / steps, own = luma(hue, 4 * i);
      return level + (value - light) * 0.6 + (hue.data[4 * i + k]! / 255 - own) * 0.4;
    }), 2), (value) => value * 1.06);
  } },
  artisticPhotocopy: { name: 'Photocopy', amount: { attribute: 'detail', most: 10, usual: 3 }, transparency: 0.3, paint(image, detail) {
    const wide = blur(grayOf(image), 0.6 + detail * 0.12), around = blur(wide, 3 + detail * 3), strong = clamp(detail * 6, 1.5, 14);
    return each(image, (value, _k, i) => 0.94 * steeper(0.62 + (wide.data[i]! - around.data[i]!) * 0.9 + (wide.data[i]! - 0.45) * clamp(detail / 4), strong, 0.5) + 0.06 * value);
  } },
  artisticGlowEdges: { name: 'Glow Edges', amount: { attribute: 'smoothness', most: 10, usual: 3 }, transparency: 0.15, paint(image, smoothness) {
    const soft = blurred(image, 0.8 + smoothness * 0.4), edges = [0, 1, 2].map((k) => blur(steepness(planeOf(image.width, image.height, (_x, _y, i) => soft.data[4 * i + k]! / 255)), 0.6));
    return each(image, (_value, k, i) => (edges[k]!.data[i]! - 0.03) * (7 + 0.4 * smoothness) + 0.05);
  } },
} as const satisfies Readonly<Record<string, Artistic>>;
export type ArtisticName = keyof typeof ARTISTIC;

// Seen through as much as it is said.
export function artistic(image: Raster, name: ArtisticName, amount?: number, transparency?: number): Raster {
  const effect: Artistic = ARTISTIC[name], through = transparency ?? effect.transparency, made = effect.paint(image, clamp(amount ?? effect.amount?.usual ?? 0, 0, effect.amount?.most));
  return through > 0 ? each(made, (value, k, i) => value + (image.data[4 * i + k]! / 255 - value) * through) : made;
}
