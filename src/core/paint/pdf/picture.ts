// What PDF cannot draw, drawn on a canvas and put in as a picture: blurs and all that is made with them.
import { paintBehind, paintScene } from '../canvas.ts';
import { contextOf, scaled, scaleWithin } from '../canvas/layer.ts';
import type { Effect, GroupItem, Rect, Scene } from '../scene.ts';
import type { Shared } from './content.ts';
import type { Ref } from './file.ts';
import { addRaster } from './images.ts';

// Effects that leave the group itself as it is, so that only they need to be a picture.
export const isBehind = ({ type }: Effect): boolean => type === 'shadow' || type === 'glow' || type === 'reflection';

const MOST_PIXELS = 1 << 22;               // a page of 200 dots to the inch

// Pixels to a point. What is blurred needs few, what has letters or edges in it needs more.
function finenessOf(items: Scene, onlyBehind: boolean): number {
  const [group] = items;
  if (!onlyBehind || group?.type !== 'group') return 4;
  const blurs = (group.effects ?? []).filter(isBehind).map((effect) => ('blur' in effect ? effect.blur : 'radius' in effect ? effect.radius : 0));
  return Math.max(1, Math.min(4, 6 / Math.min(...blurs)));
}

export function pictureOf(shared: Shared, items: Scene, bounds: Rect, onlyBehind: boolean): Ref | undefined {
  const { file, images, fonts, createCanvas, archive } = shared;
  if (!createCanvas) {
    shared.isShort = true;
    return undefined;
  }
  const fineness = finenessOf(items, onlyBehind), scale = fineness * scaleWithin({ width: bounds.width * fineness, height: bounds.height * fineness }, MOST_PIXELS);
  const canvas = createCanvas(scaled(bounds.width, scale), scaled(bounds.height, scale)), context = contextOf(canvas);
  context.scale(canvas.width / bounds.width, canvas.height / bounds.height);
  context.translate(-bounds.x, -bounds.y);
  const options = { images, fonts: fonts.source, createCanvas };
  if (onlyBehind) paintBehind(context, items[0] as GroupItem, options);
  else paintScene(context, items, options);
  const { width, height, data } = context.getImageData(0, 0, canvas.width, canvas.height);
  return addRaster(file, { width, height, data: new Uint8Array(data) }, archive);
}
