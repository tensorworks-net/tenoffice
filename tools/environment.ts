// What the library leaves to its surroundings, for scripts and tests in Node on the lab machine: a canvas, and the
// lab's fonts, with the same replacements for missing families that LibreOffice was given there.
import type { OfficeDocument } from '../src/core/document/document.ts';
import { documentFonts, fontsFor } from '../src/core/fonts/document-fonts.ts';
import type { FileFonts } from '../src/core/fonts/file-fonts.ts';
import type { Fonts } from '../src/core/fonts/fonts.ts';
import type { Context, PaintOptions } from '../src/core/paint/canvas.ts';
import type { NewCanvas } from '../src/core/paint/canvas/layer.ts';
import type { DecodeImage } from '../src/core/paint/images.ts';
import { labFonts, root } from './lab-fonts.ts';

process.env.DISABLE_SYSTEM_FONTS_LOAD = '1';  // before the package is loaded
const { createCanvas, GlobalFonts, loadImage } = await import('@napi-rs/canvas');

GlobalFonts.loadFontsFromDir(root);

export const fonts: FileFonts = labFonts();

// The same with what a document says about its fonts. Those in its file are loaded, as a page has to do it, too.
// DOCUMENT_FONTS=no goes without, to see what that brings.
const loaded = new Set<string>();
export function fontsOf(document: OfficeDocument): Fonts {
  if (process.env.DOCUMENT_FONTS === 'no') return fonts;
  for (const faces of documentFonts(document)?.embedded.values() ?? []) {
    for (const { family, weight, style, data } of faces) {
      const name = `${family} ${weight} ${style}`;
      if (!loaded.has(name)) GlobalFonts.register(Buffer.from(data), family);
      loaded.add(name);
    }
  }
  return fontsFor(document, fonts);
}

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
