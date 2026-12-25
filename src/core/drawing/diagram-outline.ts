// The outline that a diagram is: its points one after another, each below the last one before it that has a lower level.
import type { DiagramPoint } from './model.ts';

// The point that each is below, by its place in the outline; -1 for the outermost.
export function parentsOf(points: readonly Pick<DiagramPoint, 'level'>[]): number[] {
  const open: number[] = [];
  return points.map(({ level }, i) => {
    while (open.length && points[open.at(-1)!]!.level >= level) open.pop();
    const parent = open.at(-1) ?? -1;
    open.push(i);
    return parent;
  });
}

// An id that is the same for the same thing every time, so that a diagram is always written alike.
export function idFor(what: string): string {
  const hex = [0x811c9dc5, 0x1b873593, 0x9e3779b9, 0x85ebca6b].map((seed) => {
    let hash = seed;
    for (let i = 0; i < what.length; i++) hash = Math.imul(hash ^ what.charCodeAt(i), 0x01000193) ^ (hash >>> 13);
    return (hash >>> 0).toString(16).padStart(8, '0');
  }).join('').toUpperCase();
  return `{${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-A${hex.slice(17, 20)}-${hex.slice(20)}}`;
}
