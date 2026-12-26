// Drawings that are what they were but for their place, as each of a thousand is while somebody drags them all. What was made
// of them before is still true.
import type { Drawing } from '../model.ts';

// What tells one drawing from another, not what they look like.
const NAMED: ReadonlySet<string> = new Set(['frame', 'id', 'name']);

// Whether two drawings differ in no more than their frames, or are copies of each other.
export function isAlike(before: Drawing, now: Drawing): boolean {
  if (before === now) return true;
  const keys = Object.keys(now) as (keyof Drawing)[];
  return keys.length === Object.keys(before).length && keys.every((key) => NAMED.has(key) || before[key] === now[key]);
}

// How far a drawing is from where it was, if it is as large as it was, and nothing else about it is another.
export function shiftOf(before: Drawing, now: Drawing): readonly [x: number, y: number] | undefined {
  const { frame: old } = before, { frame } = now;
  if (!old || !frame || !isAlike(before, now)) return undefined;
  const isSame = frame.width === old.width && frame.height === old.height && frame.rotation === old.rotation && frame.flipH === old.flipH && frame.flipV === old.flipV;
  return isSame ? [frame.x - old.x, frame.y - old.y] : undefined;
}

// What such drawings have in common, the same object in each: to remember by. Undefined: nothing that is certain.
export function coreOf(drawing: Drawing): object | undefined {
  switch (drawing.type) {
    case 'shape': return drawing.geometry;
    case 'picture': case 'ink': return drawing.image;
    case 'group': return drawing.children;
    case 'chart': return drawing.chart;
    case 'table': return drawing.table;
    default: return undefined;
  }
}

// Whether it shows a part of what is behind it all, which is another one wherever it goes.
export const showsBackground = (drawing: Drawing): boolean => (drawing.type === 'group' ? drawing.children.some(showsBackground) : drawing.type === 'shape' && drawing.backgroundFill === true);
