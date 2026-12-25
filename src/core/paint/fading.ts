// When a group is transparent, what its items cover of each other must not show through.
import type { Scene } from './scene.ts';

// Whether making each item transparent looks the same as doing so to all of them together: if there is but one.
export function fadesAsOne(items: Scene): boolean {
  const [item] = items;
  if (items.length !== 1 || !item) return items.length === 0;
  if (item.type === 'group') return !item.effects?.length && fadesAsOne(item.items);
  return item.type === 'image' || !item.stroke || !item.fill;
}
