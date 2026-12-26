// The Unicode bidirectional algorithm, UAX #9: which way each character of a paragraph runs. Characters are given
// levels; those with an odd one run right to left. The names of the rules are the annex's.
import { BIDI_CLASS, BRACKETS, MIRRORS } from './data.ts';
import { lookup } from './table.ts';

export const bidiClassOf = lookup(BIDI_CLASS);
const classNumber = (name: (typeof BIDI_CLASS.values)[number]): number => BIDI_CLASS.values.indexOf(name);
export const L = classNumber('L'), R = classNumber('R');
const AL = classNumber('AL'), EN = classNumber('EN'), ES = classNumber('ES'), ET = classNumber('ET'), AN = classNumber('AN'),
  CS = classNumber('CS');
const NSM = classNumber('NSM'), BN = classNumber('BN'), B = classNumber('B'), S = classNumber('S'), WS = classNumber('WS'),
  ON = classNumber('ON');
const LRE = classNumber('LRE'), LRO = classNumber('LRO'), RLE = classNumber('RLE'), RLO = classNumber('RLO'),
  PDF = classNumber('PDF');
const LRI = classNumber('LRI'), RLI = classNumber('RLI'), FSI = classNumber('FSI'), PDI = classNumber('PDI');

const isIsolateStart = (c: number) => c === LRI || c === RLI || c === FSI;
const isRemoved = (c: number) => c === BN || (c >= LRE && c <= PDF);                  // rule X9
const isNeutral = (c: number) => (c >= B && c <= ON) || c >= LRI;                     // NI in the rules
const directionOf = (level: number) => (level & 1 ? R : L);
const MAX_DEPTH = 125, NO_MATCH = -1;

// Whether anything in the text runs right to left or changes the direction. If not, there is nothing to work out.
const RIGHT_TO_LEFT = /[\u0590-\u08ff\u200f\u202b\u202e\u2067\ufb1d-\ufdff\ufe70-\ufefc\ud802-\ud803\ud83a-\ud83b]/;
export const hasRightToLeft = (text: string): boolean => RIGHT_TO_LEFT.test(text);

const brackets = new Map<number, number>(), closing = new Set<number>(), mirrors = new Map<number, number>();
function fillPairs(): void {
  const both = [...BRACKETS].map((char) => char.codePointAt(0)!);
  for (let i = 0; i < both.length; i += 2) { brackets.set(both[i]!, both[i + 1]!); closing.add(both[i + 1]!); }
  const images = [...MIRRORS].map((char) => char.codePointAt(0)!);
  for (let i = 0; i < images.length; i += 2) mirrors.set(images[i]!, images[i + 1]!);
}
const ANGLE: Readonly<Record<number, number>> = { 0x232a: 0x3009, 0x2329: 0x3008 };  // canonically equal brackets
const canonical = (c: number) => ANGLE[c] ?? c;

// What is drawn for a character that runs right to left: '(' for ')'.
export function mirrored(codePoint: number): number {
  if (!mirrors.size) fillPairs();
  return mirrors.get(codePoint) ?? codePoint;
}

// The class of a character in a run that Word marks as right to left (w:rtl): what has no direction of its own runs that way
// too, so that two English words in it change places, but for the signs within a number: 102.3, 9/4/2014, 50%, and in
// Hebrew 09-7425733.
export function classInRightToLeft(text: string, index: number): number {
  const typeAt = (i: number): number => (i < 0 || i >= text.length ? ON : bidiClassOf(text.codePointAt(i)!)), type = typeAt(index);
  const isDigit = (i: number): boolean => { const one = typeAt(i); return one === EN || one === AN; };
  if (type === ET) {
    let [from, to] = [index - 1, index + 1];
    while (typeAt(from) === ET) from--;
    while (typeAt(to) === ET) to++;
    return isDigit(from) || isDigit(to) ? ET : R;
  }
  if (type === CS || type === ES) return isDigit(index - 1) && isDigit(index + 1) && (type === CS || !ARABIC.test(text)) ? type : R;
  return type === WS || type === ON ? R : type;
}
const ARABIC = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufefc]/;

export interface BidiOptions {
  // Says otherwise what class a character has: Word's runs marked right to left turn neutral characters.
  readonly classOf?: (codePoint: number, index: number) => number;
}

// The level of every UTF-16 unit. `base` is the paragraph's direction; undefined finds it from its first strong letter.
export function bidiLevels(text: string, base?: 'ltr' | 'rtl',
  { classOf = bidiClassOf }: BidiOptions = {}): { readonly levels: Uint8Array; readonly base: number } {
  if (!brackets.size) fillPairs();
  const count = text.length;
  const original = new Uint8Array(count), codes = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const code = text.codePointAt(i)!;
    codes[i] = code;
    original[i] = classOf(code, i);
    if (code > 0xffff) { i++; codes[i] = 0; original[i] = BN; } // the second half follows the first, as what rule X9 removes does
  }
  const types = original.slice();
  const match = matchIsolates(original);
  const baseLevel = base ? Number(base === 'rtl') : firstStrong(original, match, 0, count);
  const explicit = explicitLevels(original, types, match, baseLevel), levels = explicit.slice();
  for (const run of isolatingRuns(original, explicit, match))
    resolve(run, types, original, codes, explicit, levels, baseLevel, match);

  // L1: separators, and the white space before them and at the end, go back to the paragraph's level.
  let trailing = true;
  for (let i = count - 1; i >= 0; i--) {
    const type = original[i]!;
    if (type === B || type === S) { levels[i] = baseLevel; trailing = true; }
    else if (trailing && (type === WS || type >= LRI)) levels[i] = baseLevel;
    else if (!isRemoved(type)) trailing = false;
  }
  // What was removed takes the level of what is before it.
  for (let i = 0; i < count; i++) if (isRemoved(original[i]!)) levels[i] = i ? levels[i - 1]! : baseLevel;
  return { levels, base: baseLevel };
}

// For each isolate start its PDI, and the other way around (BD9).
function matchIsolates(types: Uint8Array): Map<number, number> {
  const match = new Map<number, number>(), open: number[] = [];
  for (let i = 0; i < types.length; i++) {
    if (isIsolateStart(types[i]!)) open.push(i);
    else if (types[i] === PDI && open.length) { const start = open.pop()!; match.set(start, i); match.set(i, start); }
    else if (types[i] === B) open.length = 0;
  }
  return match;
}

// P2 and P3: the level that the first strong character asks for, passing over isolates.
function firstStrong(types: Uint8Array, match: Map<number, number>, from: number, to: number): number {
  for (let i = from; i < to; i++) {
    const type = types[i]!;
    if (type === L) return 0;
    if (type === R || type === AL) return 1;
    if (isIsolateStart(type)) i = match.get(i) ?? to;
  }
  return 0;
}

// X1 to X8. Also applies directional overrides to `types`.
function explicitLevels(original: Uint8Array, types: Uint8Array, match: Map<number, number>, base: number): Uint8Array {
  const levels = new Uint8Array(original.length).fill(base);
  let stack = [{ level: base, override: NO_MATCH, isolate: false }];
  let overflowIsolates = 0, overflowEmbeddings = 0, validIsolates = 0;
  for (let i = 0; i < original.length; i++) {
    const type = original[i]!, top = stack.at(-1)!;
    const isolate = isIsolateStart(type);
    if (isolate || (type >= LRE && type <= RLO)) {
      levels[i] = top.level;
      if (isolate && top.override !== NO_MATCH) types[i] = top.override;
      const rtl = type === RLE || type === RLO || type === RLI
        || (type === FSI && firstStrong(original, match, i + 1, match.get(i) ?? original.length) === 1);
      const level = rtl ? (top.level + 1) | 1 : (top.level + 2) & ~1;
      if (level <= MAX_DEPTH && !overflowIsolates && !overflowEmbeddings) {
        if (isolate) validIsolates++;
        stack.push({ level, override: type === LRO ? L : type === RLO ? R : NO_MATCH, isolate });
      } else if (isolate) overflowIsolates++;
      else if (!overflowIsolates) overflowEmbeddings++;
    } else if (type === PDI) {
      if (overflowIsolates) overflowIsolates--;
      else if (validIsolates) {
        overflowEmbeddings = 0;
        while (!stack.pop()!.isolate);
        validIsolates--;
      }
      const now = stack.at(-1)!;
      levels[i] = now.level;
      if (now.override !== NO_MATCH) types[i] = now.override;
    } else if (type === PDF) {
      if (!overflowIsolates) {
        if (overflowEmbeddings) overflowEmbeddings--;
        else if (!top.isolate && stack.length > 1) stack.pop();
      }
      levels[i] = stack.at(-1)!.level;
    } else if (type === B) {
      levels[i] = base;
      stack = [stack[0]!];
      overflowIsolates = overflowEmbeddings = validIsolates = 0;
    } else {
      levels[i] = top.level;
      if (top.override !== NO_MATCH && type !== BN) types[i] = top.override;
    }
  }
  return levels;
}

// X10: runs of one level, joined across isolates (BD13), as lists of indexes without what X9 removes.
function isolatingRuns(original: Uint8Array, levels: Uint8Array, match: Map<number, number>): number[][] {
  const runs: number[][] = [], runAt = new Map<number, number[]>();
  let run: number[] | undefined;
  for (let i = 0; i < original.length; i++) {
    if (isRemoved(original[i]!)) continue;
    if (!run || levels[run.at(-1)!] !== levels[i] || original[run.at(-1)!] === B) { run = []; runs.push(run); runAt.set(i, run); }
    run.push(i);
  }
  const sequences: number[][] = [], taken = new Set<number[]>();
  for (const first of runs) {
    if (taken.has(first) || (original[first[0]!] === PDI && match.has(first[0]!))) continue;
    const sequence = [...first];
    for (let end = first.at(-1)!; isIsolateStart(original[end]!) && match.has(end); ) {
      const next = runAt.get(match.get(end)!);
      if (!next) break;
      taken.add(next);
      for (const i of next) sequence.push(i);
      end = next.at(-1)!;
    }
    sequences.push(sequence);
  }
  return sequences;
}

// W1 to W7, N0 to N2, I1 and I2 on one isolating run sequence.
function resolve(run: number[], types: Uint8Array, original: Uint8Array, codes: Int32Array, explicit: Uint8Array,
  levels: Uint8Array, base: number, match: Map<number, number>): void {
  const level = explicit[run[0]!]!, count = run.length;
  const neighbor = (index: number, step: number): number => {
    let i = index + step;
    while (i >= 0 && i < original.length && isRemoved(original[i]!)) i += step;
    return i >= 0 && i < original.length ? explicit[i]! : base;
  };
  const last = run[count - 1]!;
  const before = directionOf(Math.max(level, neighbor(run[0]!, -1)));
  const after = directionOf(Math.max(level, isIsolateStart(original[last]!) && !match.has(last) ? base : neighbor(last, 1)));
  const type = new Uint8Array(count);
  for (let i = 0; i < count; i++) type[i] = types[run[i]!]!;

  // Numbers and what stands beside them.
  let strong = before, previous = before;
  for (let i = 0; i < count; i++) {
    if (type[i] === NSM) type[i] = previous === PDI || isIsolateStart(previous) ? ON : previous;           // W1
    previous = type[i]!;
    if (type[i] === L || type[i] === R || type[i] === AL) strong = type[i]!;
    else if (type[i] === EN && strong === AL) type[i] = AN;                                                // W2
  }
  for (let i = 0; i < count; i++) if (type[i] === AL) type[i] = R;                                         // W3
  for (let i = 1; i < count - 1; i++) {                                                                    // W4
    const sides = type[i - 1]!;
    if (sides === type[i + 1] && ((sides === EN && (type[i] === ES || type[i] === CS)) || (sides === AN && type[i] === CS)))
      type[i] = sides;
  }
  for (let i = 0; i < count; i++) {                                                                        // W5
    if (type[i] !== ET) continue;
    let end = i;
    while (end < count && type[end] === ET) end++;
    if ((i && type[i - 1] === EN) || (end < count && type[end] === EN)) type.fill(EN, i, end);
    i = end - 1;
  }
  strong = before;
  for (let i = 0; i < count; i++) {
    if (type[i] === ES || type[i] === ET || type[i] === CS) type[i] = ON;                                  // W6
    else if (type[i] === L || type[i] === R) strong = type[i]!;
    else if (type[i] === EN && strong === L) type[i] = L;                                                  // W7
  }

  resolveBrackets(run, type, original, codes, directionOf(level), before);
  const strongOf = (t: number) => (t === EN || t === AN ? R : t);
  for (let i = 0; i < count; i++) {                                                                        // N1, N2
    if (!isNeutral(type[i]!)) continue;
    let end = i;
    while (end < count && isNeutral(type[end]!)) end++;
    const left = i ? strongOf(type[i - 1]!) : before, right = end < count ? strongOf(type[end]!) : after;
    type.fill(left === right ? left : directionOf(level), i, end);
    i = end - 1;
  }
  for (let i = 0; i < count; i++) {                                                                        // I1, I2
    const t = type[i]!;
    levels[run[i]!] = level + (level & 1 ? Number(t !== R) : t === R ? 1 : t === L ? 0 : 2);
  }
}

// N0: brackets take a direction in pairs, from what is inside them or else from what is before them.
function resolveBrackets(run: number[], type: Uint8Array, original: Uint8Array, codes: Int32Array, embedding: number,
  before: number): void {
  const open: { closes: number; at: number }[] = [], found: [number, number][] = [];
  for (let i = 0; i < run.length; i++) {
    if (type[i] !== ON) continue;
    const code = codes[run[i]!]!;
    const closes = brackets.get(code);
    if (closes !== undefined) {
      if (open.length === 63) break;
      open.push({ closes: canonical(closes), at: i });
    } else if (closing.has(code)) {
      const index = open.findLastIndex((bracket) => bracket.closes === canonical(code));
      if (index >= 0) { found.push([open[index]!.at, i]); open.length = index; }
    }
  }
  const strongOf = (t: number) => (t === EN || t === AN || t === R ? R : t === L ? L : NO_MATCH);
  for (const [start, end] of found.sort((a, b) => a[0] - b[0])) {
    let direction = NO_MATCH;
    for (let i = start + 1; i < end && direction !== embedding; i++) {
      const strong = strongOf(type[i]!);
      if (strong !== NO_MATCH) direction = strong;
    }
    if (direction === NO_MATCH) continue;
    if (direction !== embedding) {
      let context = NO_MATCH;
      for (let i = start - 1; i >= 0 && context === NO_MATCH; i--) context = strongOf(type[i]!);
      direction = (context === NO_MATCH ? before : context) === direction ? direction : embedding;
    }
    for (const at of [start, end]) {
      type[at] = direction;
      for (let i = at + 1; i < run.length && original[run[i]!] === NSM; i++) type[i] = direction;
    }
  }
}

// L2: the order from left to right of pieces with these levels.
export function visualOrder(levels: ArrayLike<number>): number[] {
  const order = Array.from({ length: levels.length }, (_, i) => i);
  let highest = 0, lowestOdd = Infinity;
  for (let i = 0; i < levels.length; i++) {
    highest = Math.max(highest, levels[i]!);
    if (levels[i]! & 1) lowestOdd = Math.min(lowestOdd, levels[i]!);
  }
  for (let level = highest; level >= lowestOdd; level--) {
    for (let i = 0; i < order.length; i++) {
      if (levels[order[i]!]! < level) continue;
      let end = i;
      while (end < order.length && levels[order[end]!]! >= level) end++;
      for (let a = i, b = end - 1; a < b; a++, b--) [order[a], order[b]] = [order[b]!, order[a]!];
      i = end;
    }
  }
  return order;
}
