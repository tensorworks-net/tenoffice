// What reading and writing a JPEG XR picture learn on the way, from what came before (ITU-T T.832, 8.8 to 8.12): which of a few codes
// fits best, how many low bits of the numbers are not worth a code, and in which order coefficients are likely to be there.
import { code, type Code, type Coder } from './bits.ts';

// Codes for the same numbers, each for other odds, and what a number says for the next of the codes against the one before it.
export interface Codes {
  readonly codes: readonly Code[];
  readonly gains: readonly (readonly number[])[];
}

export const LEVEL: Codes = {
  codes: [code('01 10 11 001 0001 00000 00001'), code('1 01 001 0001 00001 000000 000001')],
  gains: [[1, 0, -1, -1, -1, -1, -1]],
};
export const FIRST: Codes = {
  codes: [
    code('00001 000001 0000000 0000001 00100 010 00101 1 00110 0001 00111 011'),
    code('0010 00010 000000 000001 0011 010 00011 11 011 100 00001 101'),
    code('11 001 0000000 0000001 00001 010 0000010 011 100 101 0000011 0001'),
    code('001 11 0000000 00001 00010 010 0000001 011 00011 100 000001 101'),
    code('010 1 0000001 0001 0000010 011 00000000 0010 0000011 0011 00000001 00001'),
  ],
  gains: [[1, 1, 1, 1, 1, 0, 0, -1, 2, 1, 0, 0], [2, 2, -1, -1, -1, 0, -2, -1, 0, 0, -2, -1], [-1, 1, 0, 2, 0, 0, 0, 0, -2, 0, 1, 1], [0, 1, 0, 1, -2, 0, -1, -1, -2, -1, -2, -2]],
};
export const NEXT: Codes = {
  codes: [code('1 00000 001 00001 01 0001'), code('01 0000 10 0001 11 001'), code('0000 0001 01 10 11 001'), code('00000 00001 01 1 0001 001')],
  gains: [[-1, 1, 1, 1, 0, 1], [-2, 0, 0, 2, 0, 0], [-1, -1, 0, 1, -2, 0]],
};
export const GROUPS: Codes = { codes: [code('1 01 001 0000 0001'), code('1 000 001 010 011')], gains: [[0, -1, 0, 1, 1]] };
export const COLOR_BLOCKS: Codes = {
  codes: [code('010 00000 0010 00001 00010 1 011 00011 0011'), code('1 001 010 0001 000001 011 00001 0000000 0000001')],
  gains: [[2, 2, 1, 1, -1, -2, -2, -2, -3]],
};

const TURN = 8, MOST = 64;
const within = (value: number, least: number, most: number): number => Math.max(least, Math.min(most, value));

export class Adaptive {
  readonly #choice: Codes;
  #now: number;
  #down = 0;
  #up = 0;

  constructor(choice: Codes) {
    this.#choice = choice;
    this.#now = choice.codes.length > 2 ? 1 : 0;
  }

  symbol(coder: Coder, wanted: number): number {
    const { codes, gains } = this.#choice, value = coder.symbol(codes[this.#now]!, wanted), last = gains.length - 1;
    this.#down += gains[Math.max(0, this.#now - 1)]![value]!;
    this.#up += gains[Math.min(last, this.#now)]![value]!;
    return value;
  }

  adapt(): void {
    const step = this.#down < -TURN && this.#now > 0 ? -1 : this.#up > TURN && this.#now < this.#choice.codes.length - 1 ? 1 : 0;
    this.#now += step;
    this.#down = step ? 0 : within(this.#down, -MOST, MOST);
    this.#up = step ? 0 : within(this.#up, -MOST, MOST);
  }
}

// How many bits of each number go without a code, for brightness and for color: more of them if many numbers are not nothing without.
export class LowBits {
  readonly bits: [number, number];
  readonly #state: [number, number] = [0, 0];
  readonly #weigh: readonly [(count: number) => number, (count: number) => number];

  constructor(bits: number, ...weigh: [(count: number) => number, (count: number) => number]) {
    this.bits = [bits, bits];
    this.#weigh = weigh;
  }

  update(counts: readonly [number, number]): void {
    for (const i of [0, 1] as const) {
      const change = (this.#weigh[i](counts[i]) - 70) >> 2;
      if (change <= -8) {
        const state = this.#state[i] + Math.max(-16, change + 4);
        if (state >= -8 || this.bits[i] === 0) this.#state[i] = Math.max(-8, state);
        else {
          this.#state[i] = 0;
          this.bits[i]--;
        }
      } else if (change >= 8) {
        const state = this.#state[i] + Math.min(15, change - 4);
        if (state <= 8 || this.bits[i] >= 15) this.#state[i] = Math.min(8, state);
        else {
          this.#state[i] = 0;
          this.bits[i]++;
        }
      }
    }
  }
}

// The order of the 15 coefficients of a block. What is there more often than the one before it changes places with that one.
export class Scan {
  readonly order: Uint8Array;
  readonly #counts = new Uint16Array(16);

  constructor(...order: number[]) {
    this.order = Uint8Array.of(0, ...order);
    this.reset();
  }

  reset(): void {
    for (let i = 1; i < 16; i++) this.#counts[i] = 34 - 2 * i;
  }

  // Gives which coefficient the one at this place is.
  use(i: number): number {
    const order = this.order, counts = this.#counts, found = order[i]!, count = ++counts[i]!;
    if (i > 1 && count > counts[i - 1]!) {
      counts[i] = counts[i - 1]!;
      counts[i - 1] = count;
      order[i] = order[i - 1]!;
      order[i - 1] = found;
    }
    return found;
  }
}
export const acrossFirst = (): Scan => new Scan(4, 1, 5, 8, 2, 9, 6, 12, 3, 10, 13, 7, 14, 11, 15);
export const downFirst = (): Scan => new Scan(1, 2, 5, 4, 3, 6, 9, 8, 7, 12, 15, 13, 10, 11, 14);
