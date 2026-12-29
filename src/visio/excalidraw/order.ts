// The order of elements. It is that of the list, and each says besides by a word where it stands: 'a0' comes before 'a1', and
// between these two is room for 'a0V'. So several people can put things in between at once. Elements that stand as they stood keep
// their words, and others get new ones.

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', BASE = DIGITS.length;
const digit = (letter: string | undefined): number => (letter === undefined ? 0 : DIGITS.indexOf(letter));

// A word begins with a whole number, whose first letter says how long it is and whether it is less than nothing: 'a0' to 'az',
// then 'b00', and before 'a0' come 'Zz' to 'Z0'. The rest is a fraction.
const wholeLength = (key: string): number => { const first = key.charCodeAt(0); return first >= 97 && first <= 122 ? first - 95 : first >= 65 && first <= 90 ? 92 - first : 0; };
const LEAST = `A${'0'.repeat(26)}`;
export const isKey = (key: unknown): key is string => typeof key === 'string' && key.length < 1000 && /^[A-Za-z][\dA-Za-z]+$/.test(key) && key.length >= wholeLength(key) && !(key.length > wholeLength(key) && key.endsWith('0')) && key !== LEAST;

function stepped(whole: string, by: 1 | -1): string | undefined {
  const digits = [...whole.slice(1)].map(digit);
  for (let i = digits.length - 1; i >= 0; i--) {
    const next = digits[i]! + by;
    if (next >= 0 && next < BASE) { digits[i] = next; return whole[0] + digits.map((one) => DIGITS[one]).join(''); }
    digits[i] = by > 0 ? 0 : BASE - 1;
  }
  // All digits are used up: the next first letter has one more of them, or less
  const first = whole[0]!;
  if (first === (by > 0 ? 'z' : 'A')) return undefined;
  const letter = first === 'Z' && by > 0 ? 'a' : first === 'a' && by < 0 ? 'Z' : String.fromCharCode(first.charCodeAt(0) + by);
  return letter + (by > 0 ? '0' : 'z').repeat(wholeLength(letter) - 1);
}

// A fraction between two others. The upper one may be missing.
function middle(low: string, high: string | undefined): string {
  let out = '', isOpen = high === undefined;
  for (let i = 0; ; i++) {
    const from = digit(low[i]), to = isOpen ? BASE : digit(high![i]);
    if (to - from > 1) return out + DIGITS[Math.floor((from + to) / 2)];
    out += DIGITS[from];
    if (to > from) isOpen = true;
  }
}

function between(low: string | undefined, high: string | undefined): string {
  if (low === undefined && high === undefined) return 'a0';
  if (low === undefined) { const whole = high!.slice(0, wholeLength(high!)); return whole < high! ? whole : stepped(whole, -1) ?? whole + middle('', undefined); }
  const whole = low.slice(0, wholeLength(low)), part = low.slice(whole.length), next = stepped(whole, 1);
  if (high === undefined) return next ?? whole + middle(part, undefined);
  if (high.startsWith(whole)) return whole + middle(part, high.slice(whole.length));
  return next !== undefined && next < high ? next : whole + middle(part, undefined);
}

// So many of them between two, none much longer than it has to be.
export function keysBetween(low: string | undefined, high: string | undefined, count: number): string[] {
  if (count < 1) return [];
  if (high === undefined || low === undefined) {
    const keys: string[] = [];
    for (let i = 0; i < count; i++) keys.push(high === undefined ? between(keys.at(-1) ?? low, undefined) : between(undefined, keys.at(-1) ?? high));
    return high === undefined ? keys : keys.reverse();
  }
  const half = count >> 1, one = between(low, high);
  return [...keysBetween(low, one, half), one, ...keysBetween(one, high, count - half - 1)];
}

// Which of these numbers go up, taking as many as can be. -1 stands for none.
export function rising(numbers: readonly number[]): ReadonlySet<number> {
  const tails: number[] = [], before = new Int32Array(numbers.length).fill(-1), kept = new Set<number>(); // of each length the one that ends lowest
  for (const [i, value] of numbers.entries()) {
    if (value < 0) continue;
    let from = 0, to = tails.length;
    while (from < to) { const half = (from + to) >> 1; if (numbers[tails[half]!]! < value) from = half + 1; else to = half; }
    if (from > 0) before[i] = tails[from - 1]!;
    tails[from] = i;
  }
  for (let i = tails.at(-1) ?? -1; i >= 0; i = before[i]!) kept.add(i);
  return kept;
}

export interface Standing { readonly at?: number; readonly index: unknown } // where it stood in the file, and its word there

// The words of elements in their new order; undefined where one has none and needs none.
export function newKeys(all: readonly Standing[]): unknown[] {
  const isUsed = all.some(({ index }) => typeof index === 'string') || all.every(({ at }) => at === undefined), kept = rising(all.map(({ at = -1 }) => at)), keys = all.map(({ index }) => index);
  if (!isUsed) return keys;
  let low: string | undefined;
  for (let from = 0; from < all.length;) {
    if (kept.has(from)) { const key = keys[from]; if (isKey(key) && (low === undefined || key > low)) low = key; from++; continue; }
    let to = from + 1;
    while (to < all.length && !kept.has(to)) to++;
    const next = keys[to], made = keysBetween(low, isKey(next) && (low === undefined || next > low) ? next : undefined, to - from);
    for (const [i, key] of made.entries()) keys[from + i] = key;
    low = made.at(-1) ?? low;
    from = to;
  }
  return keys;
}
