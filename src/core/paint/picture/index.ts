// Pictures to save or to pass on: a page, some of what is on it, or any scene, such as a chart, as PNG, JPEG, WebP or SVG.
//
//   const png = await pictureOf(page, { images, fonts, density: 300 });
//   const svg = await pictureOf(only(page.scene, (source) => source === drawing), { type: 'svg', letters: 'shapes', images, fonts });
import type { Rgba } from '../../color.ts';
import type { Warning } from '../../document/document.ts';
import type { Fonts } from '../../fonts/fonts.ts';
import { isNowhere, sceneBounds } from '../bounds.ts';
import { type NewCanvas, offscreen } from '../canvas/layer.ts';
import type { Images } from '../images.ts';
import { type Page, type Rect, rectPath, type Scene, solid } from '../scene.ts';
import { toSvg } from '../svg.ts';
import { asShapes, type Lettered, withFonts } from './letters.ts';
import { rasterFile } from './raster.ts';
import { replaced } from './replaced.ts';

export type PictureType = 'png' | 'jpeg' | 'webp' | 'svg';

export interface PictureOptions {
  // what it is made of
  readonly images?: Images;
  readonly fonts?: Fonts;                  // for an SVG with its letters in it: from files
  readonly createCanvas?: NewCanvas;       // where there is no OffscreenCanvas, as in Node
  readonly onWarning?: (warning: Warning) => void; // which fonts could not come along

  readonly type?: PictureType;             // default PNG. WebP only where the browser can write it: Safari cannot
  readonly density?: number;               // pixels to the inch. Default 192, two for each CSS pixel. It is noted in the file
  readonly width?: number;                 // or so many pixels in all, of which one is enough. With both it is as large as fits
  readonly height?: number;
  readonly paper?: Rgba | false;           // what is behind it. Default white; false: nothing, so that it is transparent, but for JPEG, which cannot be
  readonly quality?: number;               // of JPEG and WebP, 0–1, default 0.9
  readonly letters?: 'fonts' | 'shapes' | 'names'; // of an SVG: its fonts come along (default), its letters are shapes that every program draws alike, or
                                           // there are only the names of the fonts, and it looks right where they are
}

const USUAL_DENSITY = 192;

export async function pictureOf(page: Page, options: PictureOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  const { type = 'png', density = USUAL_DENSITY } = options;
  if (type === 'svg') return new TextEncoder().encode(svgOf(page, options));
  return rasterFile(page, { ...options, type, scale: scaleFor(page, options) ?? density / 72 });
}

// Pixels for a point, if it is said how many there are to be in all.
function scaleFor(page: Page, { width, height }: PictureOptions): number | undefined {
  const scales = [width && width / page.width, height && height / page.height].filter((scale) => scale !== undefined);
  return scales.length ? Math.min(...scales) : undefined;
}

export function svgOf(page: Page, { images = new Map(), fonts, createCanvas = offscreen(), paper = [255, 255, 255, 1], letters = 'fonts', onWarning, ...size }: PictureOptions = {}): string {
  const given = { pages: [page], images, fonts, createCanvas }, drawn: Partial<Lettered> = letters === 'names' ? replaced(given, (item) => [item]) : letters === 'shapes' ? asShapes(given) : withFonts(given);
  const { pages: [{ scene } = page] = [], images: shown = images, names = fonts, style, missing = [] } = drawn;
  if ([...missing].length) onWarning?.({ message: `Fonts that are not in the picture: ${[...missing].join(', ')}` });
  const scale = scaleFor(page, size), behind: Scene = paper ? [{ type: 'path', path: rectPath({ x: 0, y: 0, width: page.width, height: page.height }), fill: solid(paper) }] : [];
  return toSvg({ ...page, scene: [...behind, ...scene] }, { images: shown, fonts: names, style, size: scale === undefined ? undefined : { width: page.width * scale, height: page.height * scale } });
}

// What of a scene is wanted, by what it shows (`Source`), with no more around it than it needs. Undefined if there is nothing.
export function only(scene: Scene, isWanted: (source: unknown) => boolean): Page | undefined {
  const found = (items: Scene): Scene => items.flatMap((item) => {
    if (item.source !== undefined && isWanted(item.source)) return [item];
    if (item.type !== 'group') return [];
    const { transform, clip, clipRule, items } = item, inside = found(items);
    return inside.length ? [{ type: 'group', items: inside, transform, clip, clipRule }] : [];
  });
  return around(found(scene));
}

// A scene as a page that is as large as what is on it.
export function around(scene: Scene, bounds: Rect = sceneBounds(scene)): Page | undefined {
  const { x, y, width, height } = bounds;
  return isNowhere(bounds) || !(width > 0 || height > 0) ? undefined : { width: Math.max(width, 1), height: Math.max(height, 1), scene: [{ type: 'group', items: scene, transform: [1, 0, 0, 1, -x, -y] }] };
}
