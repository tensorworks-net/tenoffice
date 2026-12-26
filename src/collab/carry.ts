// Somebody was away while the history was begun anew, once or several times. What they did meanwhile was done to a document
// that is no more, and is done to each that came after it, as it was when it began: for those who were there, it is as if it
// had happened at the same time as what they did. So it goes through every epoch that is over, up to the present one.
import type { Op } from '../core/document/op.ts';
import type { Change, Version } from '../core/edit/change.ts';
import { newClient } from '../core/edit/replica.ts';
import { editorOf, type Documents, type People } from './documents.ts';

// An epoch that is over, with everything that the room has of it.
export interface Past<D> {
  readonly epoch: number;
  readonly original: D;
  readonly people: People;
  readonly changes: readonly Change[];
}

// The operations that do to the end of the last epoch, which the present one began with, what `late` did in the first. Throws
// if something cannot be done any more. `known` is what they had of the first when they wrote it.
export function carry<D, S>(documents: Documents<D, S>, pasts: readonly Past<D>[], late: readonly Change[], known: Version, person: string): Op[] {
  let changes = late, ops: Op[] = [];
  for (const [i, { epoch, original, people, changes: all }] of pasts.entries()) {
    const client = newClient();
    people.add(client, person);
    if (i) {
      const fresh = editorOf(documents, original, { epoch, client, people, changes: [] });
      fresh.apply(ops);
      changes = fresh.changes();
    }
    const old = editorOf(documents, original, { epoch, client: newClient(), people, changes: all });
    ops = [];
    old.on((event) => ops.push(...event.ops));
    const [refused] = old.merge(changes);
    if (refused) throw new TypeError(refused.reason);
    old.reunite(i ? {} : known, [...new Set(changes.map(({ client }) => client))]);
    if (!ops.length) break;
  }
  return ops;
}
