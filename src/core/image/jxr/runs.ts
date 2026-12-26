// The coefficients of one block, as their sizes and how many zeros are before each (ITU-T T.832, 8.7.13 and 8.7.18).
import { Adaptive, FIRST, LEVEL, NEXT } from './adaptive.ts';
import { code, type Coder } from './bits.ts';

// Filled by reading, used by writing: `levels` are never 0.
export interface Runs {
  readonly zeros: Int32Array;
  readonly levels: Int32Array;
  count: number;
}
export const noRuns = (): Runs => ({ zeros: new Int32Array(16), levels: new Int32Array(16), count: 0 });

export class RunCodes {
  readonly first = new Adaptive(FIRST);
  readonly next = [new Adaptive(NEXT), new Adaptive(NEXT)] as const;

  adapt(): void {
    for (const one of [this.first, ...this.next]) one.adapt();
  }
}
export const levelCodes = (): readonly [Adaptive, Adaptive] => [new Adaptive(LEVEL), new Adaptive(LEVEL)];

// ---- sizes ----

const LEAST = [2, 3, 4, 6, 10, 14, 18], MORE = [0, 0, 1, 2, 2, 2];
const placeIn = (list: readonly number[], value: number): number => {
  let i = list.length - 1;
  while (i > 0 && list[i]! > value) i--;
  return i;
};

// From 2 on.
export function codeSize(coder: Coder, codes: Adaptive, size: number): number {
  const index = codes.symbol(coder, placeIn(LEAST, size));
  if (index < MORE.length) return LEAST[index]! + coder.bits(MORE[index]!, size - LEAST[index]!);
  const wanted = 31 - Math.clz32(size - 2);
  let length = coder.bits(4, Math.min(wanted - 4, 15)) + 4;
  if (length === 19) length += coder.bits(2, Math.min(wanted - 19, 3));
  if (length === 22) length += coder.bits(3, wanted - 22);
  return 2 + 2 ** length + coder.bits(length, size - 2 - 2 ** length);
}

// ---- zeros ----

const FEW = [code('1 0'), code('1 01 00'), code('1 01 001 000')], RUN = code('1 01 001 0000 0001');
interface Lengths {
  readonly least: readonly number[];
  readonly more: readonly number[];
}
const SHORT: Lengths = { least: [1, 2, 3, 4, 5], more: [0, 0, 0, 0, 1] };
const MIDDLE: Lengths = { least: [1, 2, 3, 5, 7], more: [0, 0, 1, 1, 2] };
const LONG: Lengths = { least: [1, 2, 3, 5, 7], more: [0, 0, 1, 1, 3] };

// At least one, and at most as many as there is room for.
function codeZeros(coder: Coder, most: number, zeros: number): number {
  if (most < 2) return 1;
  if (most < 5) return coder.symbol(FEW[most - 2]!, zeros - 1) + 1;
  const { least, more } = most < 7 ? SHORT : most < 11 ? MIDDLE : LONG, index = coder.symbol(RUN, placeIn(least, zeros));
  return least[index]! + coder.bits(more[index]!, zeros - least[index]!);
}

// ---- blocks ----

const LAST_BUT_ONE = code('0 110 10 111');
const END = 0, AT_ONCE = 1, LATER = 2;     // what comes after a coefficient: nothing, another one, or zeros and then another one

// There is at least one coefficient. `start` is the place of the first that there could be, out of 1 to 15.
export function codeRuns(coder: Coder, codes: RunCodes, sizes: readonly [Adaptive, Adaptive], runs: Runs, start: number): void {
  const { zeros, levels } = runs, after = (i: number): number => (i + 1 >= runs.count ? END : zeros[i + 1] ? LATER : AT_ONCE);
  const isBig = (i: number): number => (Math.abs(levels[i]!) > 1 ? 1 : 0);
  const codeLevel = (i: number, big: number, isNegative: number, context: number): void => {
    const size = big ? codeSize(coder, sizes[context]!, Math.abs(levels[i]!)) : 1;
    levels[i] = isNegative ? -size : size;
  };
  const sign = (i: number): number => coder.bits(1, levels[i]! < 0 ? 1 : 0);

  let place = start, count = 0;
  const first = codes.first.symbol(coder, (zeros[0] ? 0 : 1) | (isBig(0) << 1) | (after(0) << 2)), isNegative = sign(0);
  let next = first >> 2, context = first & next & 1;
  codeLevel(0, first & 2, isNegative, context);
  zeros[0] = first & 1 ? 0 : codeZeros(coder, 15 - place, zeros[0]!);
  place += zeros[0]! + 1;
  while (next !== END && count < 14) {
    const i = ++count;
    zeros[i] = next === AT_ONCE ? 0 : codeZeros(coder, 15 - place, zeros[i]!);
    place += zeros[i]! + 1;
    const wanted = isBig(i) | (after(i) << 1);
    const index = place < 15 ? codes.next[context]!.symbol(coder, wanted) : place === 15 ? coder.symbol(LAST_BUT_ONE, wanted) : coder.bits(1, wanted);
    next = index >> 1;
    context &= next;
    const isNegative = sign(i);
    codeLevel(i, index & 1, isNegative, context);
  }
  runs.count = count + 1;
}
