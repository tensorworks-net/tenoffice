// What the numbers of a macroblock are expected to be from those beside it and above it: only the differences are in the file (ITU-T T.832, 9.6).
import { across, COLOR_420, COLOR_422, down, GRAY, SEPARATE, type Format } from './format.ts';

const FROM_LEFT = 0, FROM_ABOVE = 1, FROM_BOTH = 2, NOT = 3;
const CLEARLY = 4;                         // times as much

// Which lows are expected to be as in the macroblock on the left, and which as in the one above.
interface Expected {
  readonly left: readonly number[];
  readonly above: readonly number[];
}
const LOWS: Expected = { left: [4, 8, 12], above: [1, 2, 3] };
const HALF: Readonly<Record<number, Expected>> = { [COLOR_420]: { left: [2], above: [1] }, [COLOR_422]: { left: [4, 2, 6], above: [4, 1] } };

export class Lows {
  readonly #format: Format;
  readonly #columns: number;
  readonly #values: Int32Array;            // of all macroblocks, before they are multiplied
  readonly #steps: Uint8Array;             // which of the steps of the tile a macroblock has

  constructor(format: Format, columns: number, rows: number) {
    this.#format = format;
    this.#columns = columns;
    this.#values = new Int32Array(columns * rows * 16 * format.components);
    this.#steps = new Uint8Array(columns * rows);
  }

  // From differences to numbers if `sign` is 1, the other way if it is -1. The neighbors have to be of the same tile.
  expect(lows: Int32Array, column: number, row: number, step: number, hasLeft: boolean, hasAbove: boolean, sign: 1 | -1): void {
    const { kind, components } = this.#format, values = this.#values, size = 16 * components, at = (row * this.#columns + column) * size;
    const left = at - size, above = at - this.#columns * size, steps = this.#steps, here = row * this.#columns + column;
    steps[here] = step;
    if (sign < 0) values.set(lows, at);
    const from = this.#direction(hasLeft, hasAbove, left, above);
    if (from === NOT) return sign > 0 ? values.set(lows, at) : undefined;
    const isAlike = from === FROM_LEFT ? steps[here - 1] === step : from === FROM_ABOVE && steps[here - this.#columns] === step;
    for (let c = 0; c < components; c++) {
      const k = 16 * c, half = c > 0 && (kind === COLOR_420 || kind === COLOR_422) ? 1 : 0;
      const average = from === FROM_LEFT ? values[left + k]! : from === FROM_ABOVE ? values[above + k]! : (values[left + k]! + values[above + k]! + half) >> 1;
      lows[k]! += sign * average;
      const expected = half ? HALF[kind]! : LOWS;
      if (isAlike) {
        if (from === FROM_LEFT) for (const i of expected.left) lows[k + i]! += sign * values[left + k + i]!;
        // The lower half of a color of half the width is above the next one.
        else for (const i of expected.above) lows[k + i]! += sign * values[above + k + (half && kind === COLOR_422 && i === 1 ? 5 : i)]!;
      }
      if (half && kind === COLOR_422 && from === FROM_ABOVE) lows[k + 5]! += sign * lows[k + 1]!;
    }
    if (sign > 0) values.set(lows, at);
  }

  // Along which the averages change less.
  #direction(hasLeft: boolean, hasAbove: boolean, left: number, above: number): number {
    if (!hasLeft || !hasAbove) return hasLeft ? FROM_LEFT : hasAbove ? FROM_ABOVE : NOT;
    const { kind } = this.#format, values = this.#values, corner = above - 16 * this.#format.components;
    const change = (from: number): number => {
      const bright = Math.abs(values[corner]! - values[from]!);
      if (kind === GRAY || kind === SEPARATE) return bright;
      const color = Math.abs(values[corner + 16]! - values[from + 16]!) + Math.abs(values[corner + 32]! - values[from + 32]!);
      return bright * (kind === COLOR_420 ? 8 : kind === COLOR_422 ? 4 : 2) + color;
    };
    const down = change(left), across = change(above);
    return down * CLEARLY < across ? FROM_ABOVE : across * CLEARLY < down ? FROM_LEFT : FROM_BOTH;
  }
}

export const ACROSS = 0, DOWN = 1, NEITHER = 2;

// Along which the highs of the blocks of a macroblock are alike, from its lows as they are in the file, before they are multiplied.
export function highsAlong({ kind, components }: Format, lows: Int32Array): number {
  const sum = (c: number, ...places: number[]): number => places.reduce((all, i) => all + Math.abs(lows[16 * c + i]!), 0);
  let across = sum(0, 1, 2, 3), down = sum(0, 4, 8, 12);
  if (kind !== GRAY && kind !== SEPARATE && components > 2) {
    for (const c of [1, 2]) {
      across += kind === COLOR_422 ? sum(c, 1, 5) : sum(c, 1);
      down += kind === COLOR_420 ? sum(c, 2) : kind === COLOR_422 ? sum(c, 2, 6) : sum(c, 4);
    }
  }
  return across * CLEARLY < down ? ACROSS : down * CLEARLY < across ? DOWN : NEITHER;
}

// The highs of each block from those of the one before it, if `sign` is 1; the other way if it is -1.
export function expectHighs(format: Format, highs: Int32Array, along: number, sign: 1 | -1): void {
  if (along === NEITHER) return;
  for (let c = 0; c < format.components; c++) {
    const wide = across(format, c), blocks = wide * down(format, c), before = along === ACROSS ? 1 : wide, step = along === ACROSS ? 4 : 1;
    for (let n = 0; n < blocks; n++) {
      const block = sign > 0 ? n : blocks - 1 - n;
      if (along === ACROSS ? block % wide === 0 : block < wide) continue;
      const at = 256 * c + 16 * block;
      for (let i = step; i <= 3 * step; i += step) highs[at + i]! += sign * highs[at - 16 * before + i]!;
    }
  }
}
