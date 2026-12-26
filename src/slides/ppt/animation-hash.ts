// By this number PowerPoint sees whether a version that only knew the old records for animations has changed them since
// (HashCode10Atom, MS-PPT 2.8.3): then the tree beside them is of no use any more. What follows is the specification's,
// with what PowerPoint's own files show beyond it: which shapes count, and that its random numbers have 15 bits.
import type { Drawing } from '../../core/drawing/model.ts';

const SIDE = 256, MEANT = 26;              // so many bytes of a record mean something, the last two are left as they were
const NOTHING = new Uint8Array();

export interface OldRecord {
  readonly shape: number;
  readonly data?: Uint8Array | undefined;  // AnimationInfoAtom; none counts as one of zeros
}

// Media count without a record too.
export const isPlayed = (shape: Drawing): boolean => shape.type === 'picture' && shape.media !== undefined;

let table: Uint32Array | undefined;

function randomNumbers(): Uint32Array {
  const numbers = new Uint32Array(SIDE * SIDE);
  let last = 1;
  const next = (): number => (last = ((last * 0x343fd + 0x269ec3) >>> 16) & 0x7fff);
  for (let i = 0; i < numbers.length; i++) numbers[i] = (next() & 0xff) | ((next() & 0xff) << 8) | ((next() & 0xff) << 16) | ((next() & 0xff) << 24);
  return numbers;
}

export function animationHash(shapes: Iterable<OldRecord>): number {
  const numbers = table ??= randomNumbers();
  let hash = 0;
  for (const { shape, data = NOTHING } of shapes) {
    for (let i = 0; i < 28; i++) hash ^= numbers[((shape % SIDE) * (i + 1)) % SIDE * SIDE + (i < MEANT ? data[i] ?? 0 : 0)]!;
  }
  return hash >>> 0;
}

// Records that say nothing count for nothing: those without an effect that do not play anything either.
export const isAnimated = (data: Uint8Array): boolean => (data[20] ?? 0) !== 0 || ((data[5] ?? 0) & 3) !== 0;
