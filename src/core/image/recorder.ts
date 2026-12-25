// Collects what a metafile draws as a scene. Pictures inside it become media of the scene's own, under ids made from
// their contents, so that scenes can be put together without mixing them up.
import { crc32 } from '../package/checksum.ts';
import type { Rgba } from '../color.ts';
import type { Media } from '../document/document.ts';
import { equal } from '../equal.ts';
import { rectPath, solid, type Item, type ImageItem, type Matrix, type PathCommand, type PathItem, type Scene } from '../paint/scene.ts';
import { isNothing, transformPath, type Clip, type ClipPath } from './clip.ts';
import { encodePng } from './png.ts';
import type { Raster } from './raster.ts';
import { compose, COPY, isIdle, operationRaster, rasterOperation, type RasterOperation } from './rop.ts';

// A drawing that stands for a picture: what a metafile turns into.
export interface Picture {
  readonly width: number;                  // points
  readonly height: number;
  readonly scene: Scene;
  readonly media: Readonly<Record<string, Media>>; // what the scene's images refer to
}

type ImageLook = Pick<ImageItem, 'crop' | 'opacity' | 'smooth'>;

const MOST_PIXELS = 1 << 28;
const UNIT = { x: 0, y: 0, width: 1, height: 1 };

export class Recorder {
  readonly #scene: Item[] = [];
  readonly #media: Record<string, Media> = {};
  readonly #groups: { readonly clip: ClipPath; readonly items: Item[] }[] = []; // the open ones, each inside the one before
  #pixels = 0;
  #blit?: { what: RasterOperation | Raster; readonly place: Matrix; readonly clip: Clip };
  #line?: { readonly look: unknown; readonly clip: Clip; readonly path: PathCommand[] };

  add(item: Item, clip: Clip): void {
    this.#flush();
    if (isNothing(clip)) return;
    let depth = 0;
    while (depth < clip.length && depth < this.#groups.length && equal(this.#groups[depth]!.clip, clip[depth])) depth++;
    this.#groups.length = depth;
    for (const layer of clip.slice(depth)) {
      const items: Item[] = [];
      this.#items().push({ type: 'group', items, clip: layer.path, clipRule: layer.rule });
      this.#groups.push({ clip: layer, items });
    }
    this.#items().push(item);
  }

  // Paths that come in pieces with the same look, as lines and pixels do, become one item.
  extend(path: readonly PathCommand[], look: Omit<PathItem, 'type' | 'path'>, clip: Clip): void {
    const line = this.#line;
    if (line && line.look === look && line.clip === clip) {
      const [first, ...rest] = path, end = line.path.at(-1)!;
      line.path.push(...(first && equal(first.slice(1), end.slice(-2)) && first[0] === 'M' ? rest : path));
      return;
    }
    const pieces = [...path];
    this.add({ type: 'path', path: pieces, ...look }, clip);
    this.#line = { look, clip, path: pieces };
  }

  // `place` puts the unit square where the picture goes.
  image(image: Raster | Media, place: Matrix, clip: Clip, look: ImageLook = {}): void {
    const item = { type: 'image', image: this.keep(image), ...look } as const;
    const [a, b, c, d, x, y] = place;
    if (b === 0 && c === 0 && a > 0 && d > 0) this.add({ ...item, bounds: { x, y, width: a, height: d } }, clip);
    else this.add({ type: 'group', transform: place, items: [{ ...item, bounds: UNIT }] }, clip);
  }

  // Puts a picture into the media, and gives its id.
  keep(image: Raster | Media): string {
    const media = 'type' in image ? image : { type: 'image/png', data: encodePng(image) };
    const id = `${crc32(media.data).toString(36)}-${media.data.length.toString(36)}`;
    this.#media[id] ??= media;
    return id;
  }

  // Puts pixels somewhere, opaque or in the way of a raster operation. They wait for the operations that may follow on
  // the same place, to become one picture with them.
  copy(raster: Raster, place: Matrix, clip: Clip): void {
    this.#flush();
    this.#blit = { what: raster, place, clip };
  }

  blit(operation: RasterOperation, place: Matrix, clip: Clip): void {
    const before = this.#blit;
    if (!before || !equal(before.place, place) || !equal(before.clip, clip)) {
      this.#flush();
      this.#blit = { what: operation, place, clip };
    } else before.what = compose('keep' in before.what ? before.what : rasterOperation(COPY, 0, before.what), operation);
  }

  // To be told before a bitmap is decoded: a small file can ask for the same huge one a thousand times.
  spend(pixels: number): void {
    this.#pixels += pixels;
    if (this.#pixels > MOST_PIXELS) throw new RangeError('More pictures than there is time for');
  }

  finish(width: number, height: number): Picture {
    this.#flush();
    return { width, height, scene: this.#scene, media: this.#media };
  }

  #items(): Item[] {
    return this.#groups.at(-1)?.items ?? this.#scene;
  }

  #flush(): void {
    this.#line = undefined;
    const blit = this.#blit;
    if (!blit) return;
    this.#blit = undefined;
    if ('keep' in blit.what && isIdle(blit.what)) return;
    const raster = 'keep' in blit.what ? operationRaster(blit.what) : blit.what;
    if (raster.data.length > 4) return this.image(raster, blit.place, blit.clip);
    const [red, green, blue, alpha] = raster.data as unknown as Rgba;
    this.add({ type: 'path', path: transformPath(rectPath(UNIT), blit.place), fill: solid([red, green, blue, alpha / 255]) }, blit.clip);
  }
}
