// A page as pixels, and these as a file: by the browser where it can, or else by ourselves.
import type { Rgba } from '../../color.ts';
import { DocumentError } from '../../error.ts';
import { withDensity } from '../../image/density.ts';
import type { Raster } from '../../image/raster.ts';
import { type Canvas, contextOf, type NewCanvas, offscreen } from '../canvas/layer.ts';
import { paintScene } from '../canvas.ts';
import type { FontNames } from '../../fonts/css.ts';
import type { Images } from '../images.ts';
import type { Page, Rect } from '../scene.ts';

export interface RasterOptions {
  readonly type: 'png' | 'jpeg' | 'webp';
  readonly scale: number;                  // pixels for a point
  readonly paper?: Rgba | false;
  readonly quality?: number;
  readonly images?: Images;
  readonly fonts?: FontNames;
  readonly createCanvas?: NewCanvas;
}

const MOST_PIXELS = 1 << 24;               // of a canvas on an iPhone; one with more stays empty there
const MOST = 1 << 28, LONGEST = 1 << 14;   // of a picture; and of a canvas in one direction
const SMALL = 0.5;                         // pixels for a point: in smaller pictures lines are as pale as they are thin
const WHITE: Rgba = [255, 255, 255, 1], USUAL_QUALITY = 0.9;

export async function rasterFile(page: Page, options: RasterOptions): Promise<Uint8Array<ArrayBuffer>> {
  const { type, scale, quality = USUAL_QUALITY, createCanvas = offscreen() } = options;
  if (!createCanvas) throw new DocumentError('unsupported', 'There is no canvas to draw on: give createCanvas');
  const width = Math.max(1, Math.round(page.width * scale)), height = Math.max(1, Math.round(page.height * scale));
  if (width * height > MOST) throw new RangeError(`A picture of ${width} × ${height} pixels is too large`);
  const size = { width, height }, drawing = { ...options, createCanvas };
  const isOne = width * height <= MOST_PIXELS && Math.max(width, height) <= LONGEST;
  if (isOne || type === 'webp') {
    const canvas = drawn(page, drawing, size, { x: 0, y: 0, ...size }), data = await encoded(canvas, `image/${type}`, quality);
    if (data) return withDensity(data, scale * 72);
    if (type === 'webp') throw new DocumentError('unsupported', 'WebP cannot be written here');
  }
  const raster = pixels(page, drawing, size);
  if (type === 'jpeg') return (await import('../../image/jpeg-writer.ts')).encodeJpeg(raster, { quality, density: scale * 72 });
  return withDensity(await (await import('../../image/png.ts')).encodePngInSlices(raster), scale * 72);
}

type Drawing = RasterOptions & { readonly createCanvas: NewCanvas };

// Any rectangle of the picture, in pixels.
function drawn(page: Page, { type, scale, paper = WHITE, images, fonts, createCanvas }: Drawing, size: Pick<Rect, 'width' | 'height'>, { x, y, width, height }: Rect): Canvas {
  const canvas = createCanvas(width, height), context = contextOf(canvas), color = paper || (type === 'jpeg' ? WHITE : undefined);
  if (color) {
    context.fillStyle = `rgba(${color.join(',')})`;
    context.fillRect(0, 0, width, height);
  }
  context.setTransform(size.width / page.width, 0, 0, size.height / page.height, -x, -y);
  paintScene(context, page.scene, { images, fonts, createCanvas, crisp: scale >= SMALL });
  return canvas;
}

function pixels(page: Page, options: Drawing, size: Pick<Rect, 'width' | 'height'>): Raster {
  const { width, height } = size, data = new Uint8Array(width * height * 4);
  const columns = Math.min(LONGEST, width), rows = Math.min(LONGEST, Math.floor(MOST_PIXELS / columns));
  for (let y = 0; y < height; y += rows) for (let x = 0; x < width; x += columns) {
    const across = Math.min(columns, width - x), down = Math.min(rows, height - y);
    const canvas = drawn(page, options, size, { x, y, width: across, height: down });
    const part = contextOf(canvas).getImageData(0, 0, across, down).data;
    if (across === width) data.set(part, y * width * 4);
    else for (let row = 0; row < down; row++) data.set(part.subarray(row * across * 4, (row + 1) * across * 4), ((y + row) * width + x) * 4);
  }
  return { width, height, data };
}

// Undefined where the canvas cannot do it, or gives something else instead, as Safari does for WebP.
async function encoded(canvas: Canvas, type: string, quality: number): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const blob = 'convertToBlob' in canvas ? await canvas.convertToBlob({ type, quality })
    : 'toBlob' in canvas ? await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, type, quality); }) : undefined;
  return blob?.type === type ? new Uint8Array(await blob.arrayBuffer()) : undefined;
}
