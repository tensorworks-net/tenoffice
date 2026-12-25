// What PDF cannot draw, drawn on a canvas and put in as a picture: blurs and all that is made with them.
import { inflate } from '../bounds.ts';
import { paintBehind, paintScene } from '../canvas.ts';
import { contextOf } from '../canvas/layer.ts';
import type { Effect, GroupItem, Rect, Scene } from '../scene.ts';
import type { Shared } from './content.ts';
import type { Ref } from './file.ts';
import { addRaster } from './images.ts';

// Effects that leave the group itself as it is, so that only they need to be a picture.
export const isBehind = ({ type }: Effect): boolean => type === 'shadow' || type === 'glow' || type === 'reflection';

const MOST_PIXELS = 1 << 22;               // a page of 200 dots to the inch

export function pictureOf({ file, images, fonts, createCanvas }: Shared, items: Scene, area: Rect, onlyBehind: boolean): { readonly ref: Ref; readonly bounds: Rect } | undefined {
  if (!createCanvas || !(area.width > 0 && area.height > 0)) return undefined;
  const bounds = inflate(area, 1);
  // Shadows are soft and need few pixels; what has letters in it needs more.
  const scale = Math.min(onlyBehind ? 2 : 4, Math.sqrt(MOST_PIXELS / (bounds.width * bounds.height)));
  const canvas = createCanvas(Math.ceil(bounds.width * scale), Math.ceil(bounds.height * scale)), context = contextOf(canvas);
  context.scale(canvas.width / bounds.width, canvas.height / bounds.height);
  context.translate(-bounds.x, -bounds.y);
  const options = { images, fonts: fonts.source, createCanvas };
  if (onlyBehind) paintBehind(context, items[0] as GroupItem, options);
  else paintScene(context, items, options);
  const { width, height, data } = context.getImageData(0, 0, canvas.width, canvas.height);
  return { ref: addRaster(file, { width, height, data: new Uint8Array(data) }), bounds };
}
