// The syntax of macroblocks, for reading and for writing (ITU-T T.832, 8.7.11 to 8.7.19). Only pictures of one component or of three equal
// ones are written.
import { acrossFirst, Adaptive, COLOR_BLOCKS, downFirst, GROUPS, LowBits, type Scan } from './adaptive.ts';
import { code, type Coder } from './bits.ts';
import { across, COLOR_420, COLOR_422, COLOR_444, down, isColor, type Format } from './format.ts';
import { codeRuns, codeSize, levelCodes, noRuns, RunCodes } from './runs.ts';

// Where in a tile a macroblock is.
export interface Place {
  readonly column: number;
  readonly row: number;
  readonly columns: number;                // of the tile
}
const startsAnew = ({ column }: Place): boolean => column % 16 === 0;
const adapts = ({ column, columns }: Place): boolean => column % 16 === 0 || column === columns - 1;

const AVERAGES = code('10 001 00001 0001 11 010 00000 011'), LOWS = code('0 100 1010 1011 1100 1101 1110 1111'), LOWS_OF_TWO = code('0 10 110 111');
const UP_TO_THREE = code('1 01 00'), COLOR_COUNT = code('1 01 000 001'), PAIRS = code('00 01 100 101 110 111');
const PAIR = [3, 5, 6, 9, 10, 12];

// Columns before rows.
const TRANSPOSED = [0, 4, 8, 12, 1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15];
const HALF_ORDER: Readonly<Record<number, readonly number[]>> = { [COLOR_420]: [2, 1, 3], [COLOR_422]: [4, 2, 1, 3, 6, 5, 7] };
const HALF_LOW_BITS: Readonly<Record<number, readonly number[]>> = { [COLOR_420]: [2, 1, 3], [COLOR_422]: [2, 1, 3, 4, 6, 5, 7] };
// Four by four, by quarters.
const QUARTERS = [0, 1, 4, 5, 2, 3, 6, 7, 8, 9, 12, 13, 10, 11, 14, 15], IN_ROWS = [0, 1, 2, 3, 4, 5, 6, 7];

// ---- which blocks have highs ----

// Which of the four blocks of a quarter have some, as the bits of a number: first how it goes on, then the rest of it.
const PATTERNS = [0, 15, 3, 12, 1, 2, 4, 8, 5, 6, 9, 10, 7, 11, 13, 14], FROM = [0, 4, 2, 8, 12, 1], EXTRA = [0, 2, 1, 2, 2, 0];
const START = [0, 5, 2, 2, 1, 1, 1, 1, 3, 3, 3, 3, 4, 4, 4, 4];
const IN_HALF = [0, 1, 4, 5];

// A pattern is given by how it differs from the one that its first bit suggests, which is that of a block beside it. By how many blocks
// there are: which bits change with which others (`mask` moved by `by`), and where the first bit comes from above and from the left.
interface Guess {
  readonly spread: readonly (readonly [mask: number, by: number])[];
  readonly above: number;
  readonly left: number;
}
const GUESS: Readonly<Record<number, Guess>> = {
  16: { spread: [[0x1, 1], [0x2, 3], [0x10, 1], [0x33, 2], [0xcc, 6], [0x3300, 2]], above: 10, left: 5 },
  8: { spread: [[0x1, 1], [0x3, 2], [0xc, 2], [0x30, 2]], above: 6, left: 1 },
  4: { spread: [[0x1, 1], [0x3, 2]], above: 2, left: 1 },
};
const ones = (bits: number): number => {
  let count = 0;
  for (let left = bits; left; left &= left - 1) count++;
  return count;
};
const within = (value: number): number => Math.max(-16, Math.min(15, value));
const LIKE_BESIDE = 0, MOSTLY_NONE = 1, MOSTLY_ALL = 2;

// `number` is how many of the four bits there are.
function codeFour(coder: Coder, number: number, wanted: number): number {
  switch (number) {
    case 1: return 1 << coder.bits(2, 31 - Math.clz32(wanted));
    case 2: return PAIR[coder.symbol(PAIRS, PAIR.indexOf(wanted))]!;
    case 3: return 15 ^ (1 << coder.bits(2, 31 - Math.clz32(15 ^ wanted)));
    default: return number ? 15 : 0;
  }
}

// ---- all bands ----

// By how much each count of numbers that are not nothing weighs, for brightness and for color: pictures with more components have more.
const WEIGHTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map((others) => (others
  ? [Math.round(240 / others), [0, 12, 6, 4, 3, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1][others]!, [0, 16, 8, 5, 4, 3, 3, 2, 2, 2, 2, 1, 1, 1, 1, 1][others]! / 16] : [0, 0, 0]));

// What has to be known for a tile of a plane, from its first macroblock on.
export class Bands {
  readonly #format: Format;
  readonly #isColor: boolean;
  readonly #isHalf: boolean;               // color of half the width
  readonly #blocks: readonly number[];
  readonly #runs = noRuns();

  readonly #averageSizes = levelCodes();
  readonly #averageBits: LowBits;

  readonly #lowCodes = [new RunCodes(), new RunCodes()] as const;
  readonly #lowSizes = levelCodes();
  readonly #lowBits: LowBits;
  readonly #lowScan = acrossFirst();
  #none = 1;                               // how often there were no lows, and how often all components had some, of late
  #all = 1;

  readonly #highCodes = [new RunCodes(), new RunCodes()] as const;
  readonly #highSizes = levelCodes();
  readonly #highBits: LowBits;
  readonly #scans = [acrossFirst(), downFirst()] as const;
  readonly #groups = new Adaptive(GROUPS);
  readonly #quarters: Adaptive;
  readonly #counts = [{ with: -4, without: 4, guess: LIKE_BESIDE }, { with: -4, without: 4, guess: LIKE_BESIDE }];
  readonly #last: Uint16Array;             // which blocks had highs, in the last macroblock and in the first one of the row
  readonly #first: Uint16Array;

  constructor(format: Format) {
    const { kind, components } = format, others = WEIGHTS[Math.min(components, 16) - 1]!;
    const weights = kind === COLOR_420 ? [120, 37, 2] : kind === COLOR_422 ? [120, 18, 1] : others;
    const learning = (band: number, bits: number, weight: number): LowBits => new LowBits(bits, (count) => count * weight, (count) => Math.floor(count * weights[band]!));
    this.#format = format;
    this.#isColor = isColor(format);
    this.#isHalf = kind === COLOR_420 || kind === COLOR_422;
    this.#blocks = Array.from({ length: components }, (_, c) => across(format, c) * down(format, c));
    this.#averageBits = learning(0, 8, 240);
    this.#lowBits = learning(1, 4, 12);
    this.#highBits = learning(2, 0, 1);
    this.#quarters = new Adaptive(this.#isColor ? COLOR_BLOCKS : GROUPS);
    this.#last = new Uint16Array(components);
    this.#first = new Uint16Array(components);
  }

  averages(coder: Coder, lows: Int32Array, place: Place): void {
    const { components } = this.#format, { bits } = this.#averageBits, counts: [number, number] = [0, 0];
    const isCoded = (c: number): number => (Math.abs(lows[16 * c]!) >> bits[c ? 1 : 0] ? 1 : 0);
    const coded = this.#isColor ? coder.symbol(AVERAGES, (isCoded(0) << 2) | (isCoded(1) << 1) | isCoded(2)) : 0;
    for (let c = 0; c < components; c++) {
      const kind = c ? 1 : 0, wanted = lows[16 * c]!, size = Math.abs(wanted), isThere = this.#isColor ? (coded >> (2 - c)) & 1 : coder.bits(1, isCoded(c));
      let value = isThere ? codeSize(coder, this.#averageSizes[this.#isColor ? kind : 0], (size >> bits[kind]) + 1) - 1 : 0;
      if (bits[kind]) value = (value << bits[kind]) | coder.bits(bits[kind], size & ((1 << bits[kind]) - 1));
      lows[16 * c] = value && coder.bits(1, wanted < 0 ? 1 : 0) ? -value : value;
      counts[kind] += isThere;
    }
    this.#averageBits.update(counts);
    if (adapts(place)) for (const sizes of this.#averageSizes) sizes.adapt();
  }

  lows(coder: Coder, lows: Int32Array, place: Place): void {
    const { kind, components } = this.#format, { bits } = this.#lowBits, counts: [number, number] = [0, 0], planes = this.#isHalf ? 2 : components;
    if (startsAnew(place)) this.#lowScan.reset();
    const there = this.#whichLows(coder, planes, this.#have(coder, lows, 16, planes, bits));
    for (let plane = 0; plane < planes; plane++) {
      const k = plane ? 1 : 0, isHalf = this.#isHalf && plane > 0;
      if (there >> plane & 1) {
        if (isHalf) this.#halfLows(coder, lows);
        else this.#block(coder, this.#lowCodes[k], this.#lowSizes, this.#lowScan, lows, 16 * plane, bits[k]);
        counts[k] += this.#runs.count;
      }
      if (!bits[k]) continue;
      if (isHalf) for (const i of HALF_LOW_BITS[kind]!) for (const c of [1, 2]) lows[16 * c + i] = lowBits(coder, lows[16 * c + i]!, bits[k], 0);
      else for (let i = 1; i < 16; i++) lows[16 * plane + TRANSPOSED[i]!] = lowBits(coder, lows[16 * plane + TRANSPOSED[i]!]!, bits[k], 0);
    }
    this.#lowBits.update(counts);
    if (adapts(place)) for (const codes of [...this.#lowCodes, ...this.#lowSizes]) codes.adapt();
  }

  // `low` has the lowest bits, less the `trim` lowest ones, which are missing; there may be none. `goesDown` says in which order the
  // coefficients come.
  highs(coder: Coder, low: Coder | undefined, trim: number, highs: Int32Array, goesDown: boolean, place: Place): void {
    const { components } = this.#format, { bits } = this.#highBits, counts: [number, number] = [0, 0], scan = this.#scans[goesDown ? 1 : 0];
    if (startsAnew(place)) for (const one of this.#scans) one.reset();
    const there = this.#whichHighs(coder, highs, place);
    for (let c = 0; c < components; c++) {
      const k = c ? 1 : 0, blocks = this.#blocks[c]!, order = blocks === 16 ? QUARTERS : IN_ROWS, missing = Math.min(trim, bits[k]);
      for (let block = 0; block < blocks; block++) {
        const at = 256 * c + 16 * order[block]!;
        const isThere = there[c]! >> block & 1;
        if (isThere) {
          this.#block(coder, this.#highCodes[k], this.#highSizes, scan, highs, at, bits[k]);
          counts[k] += this.#runs.count;
        }
        if (!bits[k]) continue;
        if (low && missing < bits[k]) for (let i = 1; i < 16; i++) highs[at + TRANSPOSED[i]!] = lowBits(low, highs[at + TRANSPOSED[i]!]!, bits[k], missing);
        else if (isThere) for (let i = 1; i < 16; i++) highs[at + i]! *= 1 << bits[k];
      }
    }
    this.#highBits.update(counts);
    if (adapts(place)) for (const codes of [...this.#highCodes, ...this.#highSizes, this.#groups, this.#quarters]) codes.adapt();
  }

  // The numbers of a block without their lowest bits.
  #block(coder: Coder, codes: RunCodes, sizes: readonly [Adaptive, Adaptive], scan: Scan, values: Int32Array, at: number, bits: number): void {
    const runs = this.#runs, { zeros, levels } = runs;
    if (coder.writes) {
      runs.count = 0;
      for (let i = 1, last = 0; i < 16; i++) {
        const value = values[at + scan.order[i]!]!, size = Math.abs(value) >> bits;
        if (!size) continue;
        zeros[runs.count] = i - last - 1;
        levels[runs.count++] = value < 0 ? -size : size;
        scan.use(i);
        last = i;
      }
      codeRuns(coder, codes, sizes, runs, 1);
      return;
    }
    codeRuns(coder, codes, sizes, runs, 1);
    for (let k = 0, i = 1; k < runs.count; k++, i++) {
      i += zeros[k]!;
      if (i > 15) break;                   // damaged
      values[at + scan.use(i)] = levels[k]!;
    }
  }

  // Those of both colors by turns.
  #halfLows(coder: Coder, lows: Int32Array): void {
    const order = HALF_ORDER[this.#format.kind]!, runs = this.#runs;
    codeRuns(coder, this.#lowCodes[1], this.#lowSizes, runs, 16 - 2 * order.length);
    for (let k = 0, i = 0; k < runs.count; k++, i++) {
      i += runs.zeros[k]!;
      if (i >= 2 * order.length) break;
      lows[16 * (1 + (i & 1)) + order[i >> 1]!] = runs.levels[k]!;
    }
  }

  // Which components have numbers that need more than the lowest bits, for a writer.
  #have(coder: Coder, values: Int32Array, size: number, planes: number, bits: readonly [number, number]): number {
    let there = 0;
    if (coder.writes) for (let c = 0; c < planes; c++) for (let i = 1; i < 16; i++) if (Math.abs(values[size * c + i]!) >> bits[c ? 1 : 0]) there |= 1 << c;
    return there;
  }

  #whichLows(coder: Coder, planes: number, wanted: number): number {
    let there = 0;
    if (!this.#isColor) {
      for (let c = 0; c < planes; c++) there |= coder.bits(1, wanted >> c & 1) << c;
      return there;
    }
    const most = 4 * planes - 5, fromTop = this.#all < this.#none, turned = (value: number): number => (fromTop ? most - value : value);
    there = this.#none <= 0 || this.#all < 0 ? turned(coder.symbol(planes === 3 ? LOWS : LOWS_OF_TWO, turned(wanted))) : coder.bits(planes, wanted);
    this.#none = Math.max(-8, Math.min(7, this.#none + (there === 0 ? -3 : 1)));
    this.#all = Math.max(-8, Math.min(7, this.#all + (there === most ? -3 : 1)));
    return there;
  }

  // Which blocks have highs that need more than the lowest bits, for each component.
  #whichHighs(coder: Coder, highs: Int32Array, { column, row }: Place): Uint16Array {
    const there = this.#last, { components } = this.#format, { bits } = this.#highBits, all = Array.from({ length: components }, (_, c) => c);
    const beside = all.map((c) => (column ? there[c]! >> GUESS[this.#blocks[c]!]!.left : row ? this.#first[c]! >> GUESS[this.#blocks[c]!]!.above : 1) & 1);
    let apart = new Array<number>(components).fill(0);
    if (coder.writes) {
      apart = all.map((c) => {
        let now = 0;
        for (let block = 0; block < 16; block++) for (let i = 1; i < 16; i++) if (Math.abs(highs[256 * c + 16 * QUARTERS[block]! + i]!) >> bits[c ? 1 : 0]) now |= 1 << block;
        there[c] = now;
        return this.#guessed(c, now, beside[c]!, true);
      });
    }
    if (this.#isColor) this.#codePatterns(coder, apart, 0, components);
    else for (const c of all) this.#codePatterns(coder, apart, c, 1);
    if (!coder.writes) for (const c of all) there[c] = this.#guessed(c, apart[c]!, beside[c]!, false);
    if (!column) this.#first.set(there);
    return there;
  }

  // From how a pattern differs to the pattern, or the other way.
  #guessed(c: number, value: number, beside: number, backwards: boolean): number {
    const blocks = this.#blocks[c]!, { spread } = GUESS[blocks]!, model = this.#counts[c ? 1 : 0]!;
    let result = value;
    if (model.guess === MOSTLY_ALL) result ^= (1 << blocks) - 1;
    else if (model.guess === LIKE_BESIDE) {
      if (!backwards) result ^= beside;
      for (let i = 0; i < spread.length; i++) {
        const [mask, by] = spread[backwards ? spread.length - 1 - i : i]!;
        result ^= (result & mask) << by;
      }
      if (backwards) result ^= beside;
    }
    const count = ones(backwards ? value : result) * (16 / blocks);
    model.with = within(model.with + count - 3);
    model.without = within(model.without + 13 - count);
    model.guess = model.with < 0 ? (model.with < model.without ? MOSTLY_NONE : MOSTLY_ALL) : model.without < 0 ? MOSTLY_ALL : LIKE_BESIDE;
    return result;
  }

  // Those of one component, or of brightness and color together, quarter by quarter.
  #codePatterns(coder: Coder, apart: number[], first: number, components: number): void {
    const { kind } = this.#format, quarter = (c: number, q: number): number => (apart[c]! >> (4 * q)) & 15;
    let wanted = 0;
    if (coder.writes) for (let q = 0; q < 4; q++) for (let c = first; c < first + components; c++) if (quarter(c, q)) wanted |= 1 << q;
    const quarters = codeFour(coder, this.#groups.symbol(coder, ones(wanted)), wanted);
    for (let q = 0; q < 4; q++) {
      if (!(quarters >> q & 1)) continue;
      const index = PATTERNS.indexOf(quarter(first, q));
      let colors = components > 1 ? (quarter(1, q) ? 1 : 0) | (quarter(2, q) ? 2 : 0) : 0;
      const size = START[index]! + (colors ? 6 : 0);
      let form = this.#quarters.symbol(coder, Math.min(size, 9) - 1) + 1;
      if (form >= 6) {
        colors = coder.symbol(UP_TO_THREE, colors - 1) + 1;
        if (form === 9) form += coder.symbol(UP_TO_THREE, size - 9);
        form -= 6;
      } else colors = 0;
      apart[first]! |= PATTERNS[FROM[form]! + coder.bits(EXTRA[form]!, index - FROM[form]!)]! << (4 * q);
      for (const c of [1, 2]) {
        if (!(colors >> (c - 1) & 1)) continue;
        if (kind === COLOR_444) {
          const now = quarter(c, q);
          apart[c]! |= codeFour(coder, coder.symbol(COLOR_COUNT, ones(now) - 1) + 1, now) << (4 * q);
        } else apart[c]! |= kind === COLOR_422 ? IN_HALF[coder.symbol(UP_TO_THREE, 0) + 1]! << IN_HALF[q]! : 1 << q;
      }
    }
  }
}

// Adds the lowest bits to a number that was read without them; the sign of one that had no others comes after them.
function lowBits(coder: Coder, value: number, count: number, trim: number): number {
  const size = Math.abs(value);
  if (coder.writes) {
    coder.bits(count, size & ((1 << count) - 1));
    if (size && !(size >> count)) coder.bits(1, value < 0 ? 1 : 0);
    return value;
  }
  const more = coder.bits(count - trim, 0) << trim;
  if (size) return value < 0 ? -((size << count) + more) : (size << count) + more;
  return more && coder.bits(1, 0) ? -more : more;
}
