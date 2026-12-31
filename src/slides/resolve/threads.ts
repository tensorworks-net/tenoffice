// Imported replies can precede their parents or answer other replies. Follow each chain once, also when
// several commands ask about the same slide. A loop has its first encountered member as its head.
import type { SlideComment } from '../model.ts';

interface Threads {
  readonly first: ReadonlyMap<string, number>;
  readonly head: ReadonlyMap<string, string>;
}

const known = new WeakMap<readonly SlideComment[], Threads>();

export function threadsOf(comments: readonly SlideComment[]): Threads {
  const cached = known.get(comments);
  if (cached) return cached;
  const first = new Map<string, number>(), head = new Map<string, string>();
  for (const [i, { id }] of comments.entries()) if (!first.has(id)) first.set(id, i);
  for (const id of first.keys()) {
    if (head.has(id)) continue;
    let at = id;
    const chain: string[] = [];
    while (!head.has(at)) {
      head.set(at, at); // where to stop if we return here
      const { parent } = comments[first.get(at)!]!;
      if (parent === undefined || !first.has(parent)) break;
      chain.push(at);
      at = parent;
    }
    const root = head.get(at)!;
    for (const child of chain) head.set(child, root);
  }
  const result = { first, head };
  known.set(comments, result);
  return result;
}
