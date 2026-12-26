// Pictures that are the value of a cell. They go where a text would, at the left and the lower edge unless the cell is
// aligned, but right up to the lines around it, as Excel has them.
import { type Rect, rectPath, type Scene } from '../../core/paint/scene.ts';
import type { CellPicture } from '../model.ts';
import type { Look } from './look.ts';
import { sideOf } from './place.ts';

export interface Size { readonly width: number; readonly height: number }

// `own` is the size of the picture itself, if that is known.
export function sizeIn(box: Rect, { size = 'fit' }: { readonly size?: CellPicture['size'] | 'fit' }, own: Size | undefined): Size {
  if (typeof size === 'object') return size;
  if (!own || size === 'fill') return box;
  if (size === 'original') return own;
  const scale = Math.min(box.width / own.width, box.height / own.height);
  return { width: own.width * scale, height: own.height * scale };
}

const PLACES = { left: 0, top: 0, justify: 0, center: 0.5, distributed: 0.5, right: 1, bottom: 1 } as const;

export function paintCellPicture(picture: CellPicture, box: Rect, look: Look, own: Size | undefined): Scene {
  const { width, height } = sizeIn(box, picture, own), side = sideOf({ value: picture.text ?? '', look });
  const bounds = { x: box.x + (box.width - width) * PLACES[side], y: box.y + (box.height - height) * PLACES[look.vertical], width, height };
  const image = { type: 'image', image: picture.media, bounds } as const;
  return width > box.width || height > box.height ? [{ type: 'group', items: [image], clip: rectPath(box) }] : [image];
}
