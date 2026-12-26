// Someone was away while the history of a document was shortened: it was written out as it was, and everyone went on from
// that with a new epoch. The changes that were made meanwhile without knowing of it are changes to the old one, and are
// refused by all who have the new one. Whoever still has the old history can bring them over.
import type { Change } from './change.ts';
import type { Refused } from './check.ts';
import type { SharedDocument } from './editor.ts';

// `old` has the history as it was when it was shortened, `fresh` is what everyone went on from, with nothing done to it
// yet. What comes back is by the client of `fresh`, which is to be a new one: for everybody who has the new history these are
// changes like any others, made at the same time as all that they have done since.
export function carryOver<D>(
  late: Iterable<Change>, old: SharedDocument<D>, fresh: SharedDocument<D>,
): { readonly changes: readonly Change[]; readonly refused: readonly Refused[] } {
  if (fresh.changes().length) throw new TypeError('This is to be the document as it was when its history was shortened');
  const { ops, refused } = old.merge(late);
  return { changes: fresh.commit(ops).changes, refused };
}
