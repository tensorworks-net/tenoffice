// What the library leaves to its surroundings, for scripts and tests in Node on the lab machine: a canvas, and the
// lab's fonts, with the same replacements for missing families that LibreOffice was given there.
import { join } from 'node:path';
import type { OfficeDocument } from '../src/core/document/document.ts';
import { documentFonts, fontsFor } from '../src/core/fonts/document-fonts.ts';
import type { FileFonts } from '../src/core/fonts/file-fonts.ts';
import type { Fonts } from '../src/core/fonts/fonts.ts';
import type { Context, PaintOptions } from '../src/core/paint/canvas.ts';
import type { NewCanvas } from '../src/core/paint/canvas/layer.ts';
import type { DecodeImage } from '../src/core/paint/images.ts';
import { index, labFonts, officeFonts, root } from './lab-fonts.ts';

process.env.DISABLE_SYSTEM_FONTS_LOAD = '1';  // before the package is loaded
const { createCanvas, GlobalFonts, loadImage } = await import('@napi-rs/canvas');

GlobalFonts.loadFontsFromDir(root);
// The canvas knows a face by the name of its family alone; "Lato Black" has to be found as such, as in a browser. Weight and
// style go with each, or the last face of a name is taken for all of them. Of a collection it loads only the first face, so that
// "Noto Sans Mono CJK" is drawn as Noto Sans CJK.
for (const [family, { faces }] of Object.entries(index.families)) {
  for (const { file, weight, style, stretch, names = [] } of faces) for (const name of new Set([family, ...names])) GlobalFonts.registerFromPath(join(root, file), name, { weight, style, stretch: `${stretch}%` });
}

// With the measures of Office's fonts where it is Word's own pages that ours are compared with.
export const fonts: FileFonts = process.env.AGAINST === 'office' ? officeFonts() :
  labFonts(process.env.AGAINST ? { likeOffice: true, lineMeasures: 'windows', fallbacks: [] } : {});

// The same with what a document says about its fonts. Those in its file are loaded, as a page has to do it, too.
// DOCUMENT_FONTS=no goes without, to see what that brings.
const loaded = new Set<string>();
export function fontsOf(document: OfficeDocument, base = fonts): Fonts {
  if (process.env.DOCUMENT_FONTS === 'no') return base;
  for (const faces of documentFonts(document)?.embedded.values() ?? []) {
    for (const { family, weight, style, data } of faces) {
      const name = `${family} ${weight} ${style}`;
      if (!loaded.has(name)) GlobalFonts.register(Buffer.from(data), family, { weight, style });
      loaded.add(name);
    }
  }
  return fontsFor(document, base);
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
