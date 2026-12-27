// A page on the screen: the canvas gets the size that it has there, as sharp as the screen is, and the pictures are waited
// for. What every application would have to write first.
import type { Media } from '../document/document.ts';
import type { Fonts } from '../fonts/fonts.ts';
import { paintNext, type Shown } from './canvas.ts';
import { scaled, scaleWithin } from './canvas/layer.ts';
import type { PaintOptions } from './canvas/painter.ts';
import { imagesIn, loadImages } from './images.ts';
import type { Page } from './scene.ts';

export interface ShowOptions extends Omit<PaintOptions, 'images' | 'fonts' | 'visible'> {
  readonly media?: Readonly<Record<string, Media>>; // of the document
  readonly fonts?: Fonts;
  readonly scale?: number;                 // CSS pixels for a point
  readonly density?: number;               // pixels of the screen for a CSS pixel
  readonly paper?: string;                 // a CSS color, '' for none
}

export const PIXELS_PER_POINT = 96 / 72;   // what is one inch long is said to be that on the screen
// Pixels for a point: what is smaller is a picture to choose by, and lines are as pale in it as they are thin. So are they
// in the thumbnails of PowerPoint since 2013, and drawings of thousands of lines would be black patches.
const SMALL = 0.5;

const REST = 200;                          // milliseconds without another picture, after which what was drawn in haste is put right

const latest = new WeakMap<object, { readonly page: Page; readonly options: ShowOptions }>(), shown = new WeakMap<object, Shown>();

// A browser can discard the backing store of a page in a background tab. The restored context is empty.
function restored(event: Event): void {
  const canvas = event.currentTarget as HTMLCanvasElement | OffscreenCanvas, request = latest.get(canvas);
  shown.delete(canvas);
  if (request) void showPage(canvas, request.page, request.options);
}

// Draws a page at once if all of its pictures are there or it has none, or else twice, first without them. A page that
// is shown on the same canvas meanwhile stays.
export async function showPage(canvas: HTMLCanvasElement | OffscreenCanvas, page: Page, options: ShowOptions = {}): Promise<void> {
  const turn = { page, options }, { media = {}, fonts } = options, ids = imagesIn(page.scene);
  if (!latest.has(canvas)) canvas.addEventListener?.('contextrestored', restored);
  latest.set(canvas, turn);
  if (!ids.size) return draw(canvas, page, options);
  // Pictures that were loaded before are there before anything is seen, so nothing flickers while someone writes.
  let isLoaded = false;
  const loading = loadImages(media, ids, fonts && { fonts }).then((images) => {
    isLoaded = true;
    if (latest.get(canvas) === turn) draw(canvas, page, options, images);
  });
  await Promise.race([loading, new Promise((resolve) => { setTimeout(resolve); })]);
  if (!isLoaded && latest.get(canvas) === turn) draw(canvas, page, options);
  return loading;
}

function draw(canvas: HTMLCanvasElement | OffscreenCanvas, { width, height, scene }: Page, options: ShowOptions, images?: PaintOptions['images']): void {
  const { media: _, scale = PIXELS_PER_POINT, density = globalThis.devicePixelRatio ?? 1, paper = 'white', ...painting } = options;
  const wanted = scale * density, pixels = { width: Math.round(width * wanted), height: Math.round(height * wanted) };
  const fit = scaleWithin(pixels), factor = wanted * fit;
  const across = scaled(pixels.width, fit), down = scaled(pixels.height, fit);
  // When turning a page shrink the long side first. Each assignment already allocates the new canvas.
  if (canvas.height > down) canvas.height = down;
  if (canvas.width !== across) canvas.width = across;
  if (canvas.height < down) canvas.height = down;
  if ('style' in canvas) Object.assign(canvas.style, { width: `${width * scale}px`, height: `${height * scale}px` });
  const context = canvas.getContext('2d') as CanvasRenderingContext2D;
  context.reset();
  if (paper) {
    context.fillStyle = paper;
    context.fillRect(0, 0, across, down);
  }
  context.scale(across / width, down / height);
  const now = paintNext(context, scene, shown.get(canvas), { crisp: factor >= SMALL, ...painting, ...(images && { images }) }), turn = latest.get(canvas);
  shown.set(canvas, now);
  if (now.isRough) setTimeout(() => { if (latest.get(canvas) === turn && shown.get(canvas) === now) draw(canvas, { width, height, scene }, options, images); }, REST);
}
