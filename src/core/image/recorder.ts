// Collects what a metafile draws as a scene. Pictures inside it become media of the scene's own, under ids made from
// their contents, so that scenes can be put together without mixing them up.
import { entryOf, setEntries, setEntry } from '../entries.ts';
import { crc32 } from '../package/checksum.ts';
import type { Rgba } from '../color.ts';
import type { Media } from '../document/document.ts';
import { equal } from '../equal.ts';
import { rectPath, solid, type Item, type ImageItem, type Matrix, type PathCommand, type Paint, type PathItem, type Rect, type Scene } from '../paint/scene.ts';
import { append, EVERYTHING, intersectAll, isNothing, transformPath, type Clip, type ClipPath } from './clip.ts';
import { encodePng } from './png.ts';
import { pixelsOf, type Raster } from './raster.ts';
import { cleaned, compose, COPY, isIdle, operationRaster, rasterOperation, type RasterOperation } from './rop.ts';

// A drawing that stands for a picture: what a metafile turns into.
export interface Picture<Inside = Media> {
  readonly width: number;                  // points
  readonly height: number;
  readonly scene: Scene;
  readonly media: Readonly<Record<string, Inside>>; // what the scene's images refer to
}
// As the players make it, with the pixels inside still to be compressed.
export type RawPicture = Picture<Media | Raster>;

type ImageLook = Pick<ImageItem, 'crop' | 'opacity' | 'smooth'>;

const MOST_PIXELS = 1 << 28, MOST_HELD = 1 << 26;
type Filled = PathItem & { readonly fill: Paint & { readonly type: 'solid' } };
const isBlack = (item: Item): item is Filled => item.type === 'path' && item.fill?.type === 'solid' && !item.fill.color.some((value, i) => i < 3 && value);
export const UNIT: Rect = { x: 0, y: 0, width: 1, height: 1 };

const filled = (color: Rgba, place: Matrix): PathItem => ({ type: 'path', path: transformPath(rectPath(UNIT), place), fill: solid(color) });
const colorOf = ({ data: [red = 0, green = 0, blue = 0, alpha = 0] }: Raster): Rgba => [red, green, blue, alpha / 255];
const shownColor = (operation: RasterOperation): Rgba => colorOf(operationRaster(operation));

// The color that an operation inverts everything with, if that is what it does.
function invertedColor(what: RasterOperation | Raster): Rgba | undefined {
  if (!('keep' in what) || what.keep.length > 1 || what.keep[0] !== 0xffffff) return undefined;
  const color = what.flip[0]!;
  return color ? [color & 255, (color >> 8) & 255, color >> 16, 1] : undefined;
}

// Gradients were drawn as bands that touch each other. Edges that are smoothed let the page shine through between them, so
// each band goes on under the next one.
const isBand = (item: Item): item is Filled => item.type === 'path' && !item.stroke && item.fill?.type === 'solid' && item.fill.color[3] === 1 && item.path.length < 10;
const isGradient = (band: Filled, next: Filled): boolean => {
  const MOST_STEP = 40, MOST_OFF = 1e-6;
  if (band.rule !== next.rule || band.fill.color.some((value, i) => Math.abs(value - next.fill.color[i]!) > MOST_STEP)) return false;
  const shared = next.path.filter(([, x, y]) => x !== undefined && band.path.some(([, otherX, otherY]) => Math.abs(x - otherX!) + Math.abs(y! - otherY!) < MOST_OFF));
  return shared.length > 1;
};

// A number for its pixels, all but certainly not that of any other picture in the file.
function contentOf(raster: Raster): string {
  const pixels = pixelsOf(raster);
  let first = 0, second = 0;
  for (let i = 0; i < pixels.length; i++) {
    first = Math.imul(first ^ pixels[i]!, 0x9e3779b1);
    first ^= first >>> 15;
    second = (Math.imul(second, 31) + pixels[i]!) | 0;
  }
  return (first >>> 0).toString(36) + (second >>> 0).toString(36);
}

// Large ones are not worth a look at every point: if they are the same, there is only a group more.
const isSame = (a: ClipPath, b: ClipPath): boolean => a === b || (a.path.length < 1000 && equal(a, b));

// The unit square goes to almost the same place. Of the three operations that make a color half transparent, PowerPoint moves the
// middle one by a pixel, for the pattern of its brush, and Office gives it in parts of a pixel but the others in whole ones. For a
// bar that is ten pixels wide this is a lot. Pictures are taken more strictly, or one would become one with its shadow. The bands
// of a scanned page are a whole height apart.
const isNear = (a: Matrix, b: Matrix, share: number): boolean => {
  const most = share * Math.min(Math.hypot(a[0], a[1]), Math.hypot(a[2], a[3]));
  return a.every((number, at) => Math.abs(number - b[at]!) <= most);
};

// How many items there are, and commands in their paths.
const sizeOf = (scene: Scene): number =>
  scene.reduce((sum, item) => sum + 1 + (item.type === 'group' ? sizeOf(item.items) : item.type === 'path' ? item.path.length : 0), 0);

export class Recorder {
  triangles = 0;                           // how many with several colors there are, for `shadedTriangle`
  readonly #scene: Item[] = [];
  readonly #media: Record<string, Media | Raster> = {};
  readonly #ids = new WeakMap<Raster | Media, string>();
  readonly #groups: { readonly clip: ClipPath; readonly items: Item[] }[] = []; // the open ones, each inside the one before
  #pixels = 0;
  #held = 0;                               // pixels that wait to be compressed
  #commands: number;
  #blit?: { what: RasterOperation | Raster; composed?: boolean; readonly place: Matrix; readonly clip: Clip };
  #stencil?: { readonly clip: Clip; readonly items: PathItem[]; readonly shown: PathItem[]; hole?: Filled; holeClip: Clip; again: number };
  #line?: { readonly look: unknown; readonly clip: Clip; readonly path: PathCommand[] };

  // `size` is that of the file, which cannot have more commands than bytes, unless it uses some again.
  constructor(size = 0) {
    this.#commands = size + (1 << 20);
  }

  add(item: Item, clip: Clip): void {
    const blit = this.#blit, color = blit && invertedColor(blit.what);
    if (color && isBlack(item)) {
      this.#blit = undefined;              // see `invert`
      this.invert(filled(color, blit.place), filled(shownColor(blit.what as RasterOperation), blit.place), blit.clip);
    }
    const stencil = this.#stencil;
    if (stencil && !stencil.hole && isBlack(item)) {
      stencil.hole = item;
      stencil.holeClip = clip;
      return;
    }
    this.#flush();
    if (isNothing(clip)) return;
    let depth = 0;
    while (depth < clip.length && depth < this.#groups.length && isSame(this.#groups[depth]!.clip, clip[depth]!)) depth++;
    this.#groups.length = depth;
    for (const layer of clip.slice(depth)) {
      const items: Item[] = [];
      this.#items().push({ type: 'group', items, clip: layer.path, clipRule: layer.rule });
      this.#groups.push({ clip: layer, items });
    }
    const items = this.#items(), last = items.at(-1);
    if (last && isBand(last) && isBand(item) && isGradient(last, item)) items[items.length - 1] = { ...last, path: [...last.path, ...item.path] };
    items.push(item);
  }

  // Before there were clipping paths and transparency, one drew something inverting, filled the shape it was to have with
  // black, and drew the same again: what is outside of the shape is as before, and inside is the drawing, or a part of it
  // if the shape was only gray. `shown` is what an item looks like without the rest.
  invert(item: PathItem, shown: PathItem, clip: Clip): void {
    let stencil = this.#stencil;
    if (stencil && (!equal(stencil.clip, clip) || (stencil.hole && !equal(stencil.items[stencil.again], item)))) stencil = undefined;
    if (!stencil) {
      this.#flush();
      this.#stencil = { clip, items: [item], shown: [shown], holeClip: EVERYTHING, again: 0 };
    } else if (!stencil.hole) {
      stencil.items.push(item);
      stencil.shown.push(shown);
    } else if (++stencil.again === stencil.items.length) {
      const { items, hole, holeClip } = stencil;
      this.#stencil = undefined;
      const opacity = hole.fill.color[3];
      this.add({ type: 'group', clip: hole.path, clipRule: hole.rule, items, ...(opacity < 1 && { opacity }) }, intersectAll(clip, holeClip));
    }
  }

  // Paths that come in pieces with the same look, as lines and pixels do, become one item.
  extend(path: readonly PathCommand[], look: Omit<PathItem, 'type' | 'path'>, clip: Clip): void {
    const line = this.#line;
    if (line && line.look === look && line.clip === clip) {
      const [first, ...rest] = path, end = line.path.at(-1)!;
      append(line.path, first && equal(first.slice(1), end.slice(-2)) && first[0] === 'M' ? rest : path);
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

  // `place` takes the other picture's points to ours. `part` of it is shown, in fractions.
  include(picture: RawPicture, place: Matrix, clip: Clip, part = UNIT, opacity = 1): void {
    const { width, height, scene } = picture;
    this.spendPath(sizeOf(scene));
    setEntries(this.#media, picture.media);
    const shown = rectPath({ x: part.x * width, y: part.y * height, width: part.width * width, height: part.height * height });
    this.add({ type: 'group', transform: place, clip: shown, items: scene, ...(opacity < 1 && { opacity }) }, clip);
  }

  // Puts a picture into the media, and gives its id. The same one is often drawn again and again.
  keep(image: Raster | Media): string {
    let id = this.#ids.get(image);
    if (id) return id;
    id = 'type' in image ? `${crc32(image.data).toString(36)}-${image.data.length.toString(36)}` : `${contentOf(image)}-${image.width}x${image.height}`;
    if (!entryOf(this.#media, id)) {
      const isTooMuch = 'width' in image && (this.#held += image.data.length / 4) > MOST_HELD;
      setEntry(this.#media, id, isTooMuch ? { type: 'image/png', data: encodePng(image) } : image);
    }
    this.#ids.set(image, id);
    return id;
  }

  // Puts pixels somewhere, opaque or in the way of a raster operation. They wait for the operations that may follow on
  // the same place, to become one picture with them.
  copy(raster: Raster, place: Matrix, clip: Clip): void {
    this.#flush();
    this.#blit = { what: raster, place, clip };
  }

  blit(operation: RasterOperation, place: Matrix, clip: Clip): void {
    const color = this.#stencil?.hole && invertedColor(operation);
    if (color) return this.invert(filled(color, place), filled(shownColor(operation), place), clip);
    const before = this.#blit;
    const isBrush = before && 'keep' in before.what && before.what.keep.length === 1 && operation.keep.length === 1;
    if (!before || !isNear(before.place, place, isBrush ? 0.1 : 0.02) || !equal(before.clip, clip)) {
      this.#flush();
      this.#blit = { what: operation, place, clip };
    } else {
      this.spend(8 * ('keep' in before.what ? before.what.keep.length : before.what.data.length / 4));
      before.what = compose('keep' in before.what ? before.what : rasterOperation(COPY, 0, before.what), operation);
      before.composed = true;
    }
  }

  // To be told before a bitmap is decoded: a small file can ask for the same huge one a thousand times.
  spend(pixels: number): void {
    this.#pixels += pixels;
    if (this.#pixels > MOST_PIXELS) throw new RangeError('More pictures than there is time for');
  }

  // The same for paths and text, which short records can use again: by how many commands or characters there are.
  spendPath(commands: number): void {
    this.#commands -= commands;
    if (this.#commands < 0) throw new RangeError('More to draw than there is time for');
  }

  finish(width: number, height: number): RawPicture {
    this.#flush();
    return { width, height, scene: this.#scene, media: this.#media };
  }

  #items(): Item[] {
    return this.#groups.at(-1)?.items ?? this.#scene;
  }

  #flush(): void {
    this.#line = undefined;
    const stencil = this.#stencil;
    if (stencil) {
      this.#stencil = undefined;           // it was something else
      const { shown, hole, holeClip, clip, again } = stencil;
      for (const item of shown) this.add(item, clip);
      if (hole) this.add(hole, holeClip);
      for (const item of shown.slice(0, again)) this.add(item, clip);
    }
    const blit = this.#blit;
    if (!blit) return;
    this.#blit = undefined;
    const what = 'keep' in blit.what && blit.composed ? cleaned(blit.what) : blit.what;
    if ('keep' in what && isIdle(what)) return;
    const raster = 'keep' in what ? operationRaster(what) : what;
    if (raster.data.length > 4) return this.image(raster, blit.place, blit.clip);
    this.add(filled(colorOf(raster), blit.place), blit.clip);
  }
}
