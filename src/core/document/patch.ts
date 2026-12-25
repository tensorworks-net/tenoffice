// The fewest operations that change some properties of an object, one for each, so that those that others change at the
// same time stay as they made them.
import { entryOf } from '../entries.ts';
import { equal } from '../equal.ts';
import type { Patch } from '../text/delta.ts';
import { get, type Op, type Path } from './op.ts';

// A property that is null is taken away. If there is no object at the path yet, it is made.
export function setProps<P extends object>(document: unknown, path: Path, change: Patch<P>): Op[] {
  const old = get(document, path) as Record<string, unknown> | undefined;
  const changes = Object.entries(change).map(([key, value]) => [key, value ?? undefined] as const).filter(([key, value]) => !equal(entryOf(old, key), value));
  if (old === undefined) return changes.length ? [{ path, set: Object.fromEntries(changes) }] : [];
  return changes.map(([key, set]) => ({ path: [...path, key], set }));
}

// An id that is not taken in any of these: random, for several people may add things at once.
export function newId(prefix: string, ...taken: readonly (Readonly<Record<string, unknown>> | undefined)[]): string {
  for (;;) {
    const id = prefix + crypto.getRandomValues(new Uint32Array(1))[0]!.toString(36);
    if (!taken.some((used) => used && Object.hasOwn(used, id))) return id;
  }
}
