// What someone knew at some point: how many changes of each of the others. People are numbered in the order in which this
// copy has met them. Those who know nearly the same share nearly all of it, for a document that has been opened a thousand
// times has a thousand clients, each of whom knew all before.
export interface Known {
  readonly sum: number;                    // of all changes
  readonly chunks: readonly Chunk[];
}
interface Chunk {
  readonly sum: number;
  readonly counts: readonly number[];
}

const SIZE = 64;                           // people in a chunk
const NOBODY: Chunk = { sum: 0, counts: [] };
export const NOTHING: Known = { sum: 0, chunks: [] };

export const countIn = ({ chunks }: Known, person: number): number => chunks[Math.floor(person / SIZE)]?.counts[person % SIZE] ?? 0;

// With more changes of someone.
export function raised(known: Known, person: number, count: number): Known {
  const at = Math.floor(person / SIZE), chunks = [...known.chunks];
  while (chunks.length <= at) chunks.push(NOBODY);
  const { sum, counts } = chunks[at]!, more = count - countIn(known, person), all = [...counts];
  while (all.length <= person % SIZE) all.push(0);
  all[person % SIZE] = count;
  chunks[at] = { sum: sum + more, counts: all };
  return { sum: known.sum + more, chunks };
}

// What two know together.
export function together(a: Known, b: Known): Known {
  if (a === b || !b.sum) return a;
  if (!a.sum) return b;
  const chunks = Array.from({ length: Math.max(a.chunks.length, b.chunks.length) }, (_, i) => joined(a.chunks[i] ?? NOBODY, b.chunks[i] ?? NOBODY));
  const sum = chunks.reduce((sum, chunk) => sum + chunk.sum, 0);
  return sum === a.sum ? a : sum === b.sum ? b : { sum, chunks };
}

function joined(a: Chunk, b: Chunk): Chunk {
  if (a === b || !b.sum) return a;
  if (!a.sum) return b;
  // Nearly always one of the two has it all, so nothing is made before that is known.
  const { counts: ours } = a, { counts: theirs } = b, length = Math.max(ours.length, theirs.length);
  let sum = 0;
  for (let i = 0; i < length; i++) sum += Math.max(ours[i] ?? 0, theirs[i] ?? 0);
  return sum === a.sum ? a : sum === b.sum ? b : { sum, counts: Array.from({ length }, (_, i) => Math.max(ours[i] ?? 0, theirs[i] ?? 0)) };
}
