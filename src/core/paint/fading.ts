// Which groups have to be drawn by themselves and then put down as a whole: when one is transparent, what its items cover of
// each other must not show through; and items that blend with each other must not do so with what is behind the group.
import type { Scene } from './scene.ts';

// Whether making each item transparent looks the same as doing so to all of them together: if there is but one.
export function fadesAsOne(items: Scene): boolean {
  const [item, ...others] = items.filter((item) => item.type !== 'text' || item.fill || item.stroke);
  if (!item || others.length) return !item;
  if (item.type === 'group') return !item.effects?.length && fadesAsOne(item.items);
  return item.type === 'image' || !item.stroke || !item.fill;
}

export const blendsInside = (items: Scene): boolean => items.some((item) => item.type === 'group' && item.blend !== undefined);
