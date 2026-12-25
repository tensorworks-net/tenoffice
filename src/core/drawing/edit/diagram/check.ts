// What holds in the outline of every diagram, and how to make it so again after several people changed one at once.
import type { Path } from '../../../document/op.ts';
import { idFor, parentsOf } from '../../diagram-outline.ts';
import type { DiagramFrame, DiagramPoint } from '../../model.ts';
import type { Draft } from '../draft.ts';

// A point is at most one level below the one before it: how deep it is, is all that a file says.
function levels(points: readonly DiagramPoint[]): number[] {
  const all: number[] = [];
  for (const parent of parentsOf(points)) all.push(parent < 0 ? 0 : all[parent]! + 1);
  return all;
}

export function* faultsOfDiagram({ content }: DiagramFrame): Generator<string> {
  if (!content) return;
  const { points } = content, proper = levels(points);
  if (new Set(points.map(({ id }) => id)).size < points.length) yield 'has two points of one id';
  if (points.some(({ level }, i) => level !== proper[i])) yield 'has a point that is below nothing';
}

export function repairDiagram(draft: Draft<unknown>, at: Path): void {
  const { points = [] } = draft.get<DiagramFrame>(at)?.content ?? {}, seen = new Set<string>(), proper = levels(points);
  for (const [i, { id, level }] of points.entries()) {
    let own = id;
    for (let n = 1; seen.has(own); n++) own = idFor(`${id} ${n}`);
    seen.add(own);
    if (own !== id) draft.set([...at, 'content', 'points', i, 'id'], own);
    if (level !== proper[i]) draft.set([...at, 'content', 'points', i, 'level'], proper[i]);
  }
}
