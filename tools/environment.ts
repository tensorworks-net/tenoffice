// What the library leaves to its surroundings, for scripts and tests in Node on the lab machine: a canvas, and the
// lab's fonts, with the same replacements for missing families that LibreOffice was given there.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Fonts } from '../src/core/fonts/fonts.ts';
import type { Context, PaintOptions } from '../src/core/paint/canvas.ts';
import type { NewCanvas } from '../src/core/paint/canvas/layer.ts';
import { cssFont } from '../src/core/paint/canvas/text.ts';
import type { DecodeImage } from '../src/core/paint/images.ts';
import type { Font } from '../src/core/paint/scene.ts';
import type { FontIndex } from './reference/fonts.ts';

process.env.DISABLE_SYSTEM_FONTS_LOAD = '1';  // before the package is loaded
const { createCanvas, GlobalFonts, loadImage } = await import('@napi-rs/canvas');

const index: FontIndex = JSON.parse(readFileSync(join(import.meta.dirname, 'reference/fonts.json'), 'utf8'));
const root = index.root.replace(/^~/, homedir());

const byName = <T>(entries: Readonly<Record<string, T>>): Map<string, T> => new Map(Object.entries(entries).map(([name, value]) => [name.toLowerCase(), value]));
const aliases = byName(index.aliases);
const families = new Map(Object.keys(index.families).map((name) => [name.toLowerCase(), name]));

GlobalFonts.loadFontsFromDir(root);

// The family the lab has for one that a document names.
export const resolveFamily = (name: string): string => families.get(name.toLowerCase()) ?? aliases.get(name.toLowerCase())?.family ?? index.default;

const measuring = createCanvas(1, 1).getContext('2d');
const set = (font: Font, features: readonly string[] = [], rtl = false) => {
  measuring.font = cssFont({ ...font, size: 1000 }, { resolve: resolveFamily });
  measuring.direction = rtl ? 'rtl' : 'ltr';
  measuring.fontKerning = features.includes('-kern') ? 'none' : 'normal';
  return measuring;
};

// Until there are font files to measure with: the canvas's idea of them.
export const fonts: Fonts = {
  width: (text, font, { features, rtl } = {}) => (set(font, features, rtl).measureText(text).width * font.size) / 1000,
  metrics(font) {
    const { fontBoundingBoxAscent, fontBoundingBoxDescent } = set(font).measureText('x');
    const size = font.size;
    return {
      ascent: (fontBoundingBoxAscent * size) / 1000, descent: (fontBoundingBoxDescent * size) / 1000, lineGap: 0,
      underlinePosition: size * 0.12, underlineThickness: size * 0.05, strikePosition: size * 0.26, xHeight: size * 0.5, capHeight: size * 0.7,
    };
  },
  resolve: resolveFamily,
};

export const newCanvas: NewCanvas = (width, height) => createCanvas(width, height) as unknown as OffscreenCanvas;

export const decodeImage: DecodeImage = async (data) => (await loadImage(data)) as unknown as ImageBitmap;

export const paintOptions: PaintOptions = { fonts, createCanvas: newCanvas };

export function canvas(width: number, height: number, background = '#fff') {
  const canvas = createCanvas(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)));
  const context = canvas.getContext('2d');
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, context: context as unknown as Context };
}
