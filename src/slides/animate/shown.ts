// What was painted, with the look that an animation gives it at the moment.
import { transformPath } from '../../core/drawing/geometry/transform.ts';
import { inflate, sceneBounds } from '../../core/paint/bounds.ts';
import { multiply, rectPath, rotation, translation, type GroupItem, type Matrix, type Rect, type Scene } from '../../core/paint/scene.ts';
import { AT_REST, type Box, type Look } from './state.ts';

// `bounds` is what a mask reaches over, where the items are only some of those that come together.
export function masked(items: Scene, mask: GroupItem['clip'], bounds: Rect = sceneBounds(items)): Scene {
  if (!mask) return items;
  const { x, y, width, height } = inflate(bounds, 1);
  return items.length ? [{ type: 'group', items, clip: transformPath(mask, [width, 0, 0, height, x, y]) }] : [];
}

export function shown(items: Scene, look: Look, { x, y, width, height, rotation: own = 0 }: Box & { readonly rotation?: number }, bounds?: Rect): Scene {
  if (look === AT_REST) return items;
  if (!look.visible || look.opacity <= 0 || !look.scaleX || !look.scaleY || !items.length) return [];
  let scene = items;
  if (look.slide) {
    const room = bounds ?? sceneBounds(items);
    scene = [{ type: 'group', clip: rectPath(room), items: [{ type: 'group', items, transform: translation(look.slide[0] * room.width, look.slide[1] * room.height) }] }];
  }
  for (const mask of look.masks) scene = masked(scene, mask, bounds);
  const middleX = x + width / 2, middleY = y + height / 2, scaled: Matrix = [look.scaleX, 0, (look.shear ?? 0) * look.scaleY, look.scaleY, 0, 0];
  const moves = look.x || look.y || look.rotation || look.scaleX !== 1 || look.scaleY !== 1 || look.shear;
  if (!moves && look.opacity >= 1) return scene;
  const turn = [translation(middleX + look.x, middleY + look.y), rotation(look.rotation + own), scaled, rotation(-own), translation(-middleX, -middleY)].reduce(multiply);
  return [{ type: 'group', items: scene, ...(moves && { transform: turn }), ...(look.opacity < 1 && { opacity: look.opacity }) }];
}
