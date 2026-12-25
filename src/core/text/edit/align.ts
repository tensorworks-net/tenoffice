// What two sequences have in common: words of two texts, paragraphs, rows. Items are the same if their numbers are.
type Numbers = Int32Array | readonly number[];

const SMALL = 3000;                        // so many items of both are compared exactly
const MOST = 1500;                         // differences between them after which they have nothing in common

// For each item of `a` the index of the same in `b`, or -1. The indices rise.
export function align(a: Numbers, b: Numbers): Int32Array {
  const found = new Int32Array(a.length).fill(-1);
  // From the top of the stack: stretches of both of which what is around them is known to be the same.
  const open: (readonly [from: number, to: number, start: number, end: number])[] = [[0, a.length, 0, b.length]];
  for (let next = open.pop(); next; next = open.pop()) {
    let [from, to, start, end] = next;
    while (from < to && start < end && a[from] === b[start]) found[from++] = start++;
    while (from < to && start < end && a[to - 1] === b[end - 1]) found[--to] = --end;
    if (from === to || start === end) continue;
    const anchors = to - from + end - start > SMALL ? onlyOnce(a, b, from, to, start, end) : [];
    if (!anchors.length) shortest(a, b, from, to, start, end, found);
    for (const [i, j] of anchors) {
      found[i] = j;
      open.push([from, i, start, j]);
      [from, start] = [i + 1, j + 1];
    }
    if (anchors.length) open.push([from, to, start, end]);
  }
  return found;
}

// Items that are in both stretches just once stand for each other: the most of them that are in the same order.
function onlyOnce(a: Numbers, b: Numbers, from: number, to: number, start: number, end: number): [number, number][] {
  const seen = new Map<number, { a: number; b: number }>(); // where, or -1: not yet, -2: several times
  for (let i = from; i < to; i++) {
    const known = seen.get(a[i]!);
    if (known) known.a = -2;
    else seen.set(a[i]!, { a: i, b: -1 });
  }
  for (let j = start; j < end; j++) {
    const known = seen.get(b[j]!);
    if (known) known.b = known.b === -1 ? j : -2;
  }
  // The longest rise in `b`: for each length the lowest end that one of it can have.
  const both = [...seen.values()].filter((one) => one.a >= 0 && one.b >= 0), ends: number[] = [], before = new Int32Array(both.length);
  for (const [index, one] of both.entries()) {
    let low = 0, high = ends.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (both[ends[middle]!]!.b < one.b) low = middle + 1;
      else high = middle;
    }
    before[index] = low ? ends[low - 1]! : -1;
    ends[low] = index;
  }
  const result: [number, number][] = [];
  for (let at = ends.at(-1) ?? -1; at >= 0; at = before[at]!) result.push([both[at]!.a, both[at]!.b]);
  return result.reverse();
}

// The fewest items taken out and put in (E. W. Myers, An O(ND) Difference Algorithm, 1986). `reach` has for each diagonal how
// far into `a` one gets with so many of them.
function shortest(a: Numbers, b: Numbers, from: number, to: number, start: number, end: number, found: Int32Array): void {
  const n = to - from, m = end - start, most = Math.min(n + m, MOST), reach = new Int32Array(2 * most + 3), middle = most + 1, steps: Int32Array[] = [];
  const isDown = (d: number, k: number, at: Int32Array, zero: number): boolean => k === -d || (k !== d && at[zero + k - 1]! < at[zero + k + 1]!);
  for (let d = 0; d <= most; d++) {
    steps.push(reach.slice(middle - d - 1, middle + d + 2)); // what was reached with one less, with diagonal 0 at d + 1
    for (let k = -d; k <= d; k += 2) {
      let x = isDown(d, k, reach, middle) ? reach[middle + k + 1]! : reach[middle + k - 1]! + 1, y = x - k;
      while (x < n && y < m && a[from + x] === b[start + y]) { x++; y++; }
      reach[middle + k] = x;
      if (x < n || y < m) continue;
      // Back the same way: along each diagonal they are the same.
      let [i, j] = [n, m];
      for (let left = d; left >= 0; left--) {
        const at = steps[left]!, diagonal = i - j, down = isDown(left, diagonal, at, left + 1), begin = left === 0 ? 0 : down ? at[left + 1 + diagonal + 1]! : at[left + 1 + diagonal - 1]! + 1;
        while (i > begin) found[from + --i] = start + --j;
        if (down) j--;
        else i--;
      }
      return;
    }
  }
}

// Takes back what is the same by chance: between two changes, no more than what changes on either side of it. What there is
// would only have to be read in pieces.
export function withoutChance(found: Int32Array, length: number, weigh: (index: number) => number, weighOther: (index: number) => number): Int32Array {
  interface Same { readonly from: number; readonly to: number; readonly weight: number; gone: number; come: number } // and what is taken out and put in before it
  const result = found.slice(), kept: Same[] = [];
  let gone = 0, come = 0, other = 0, i = 0;
  const settle = (): void => { // is told what comes after the last of `kept`
    for (let last = kept.at(-1); last; last = kept.at(-1)) {
      if (!(gone || come) || !(last.gone || last.come) || last.weight > Math.max(gone, come) || last.weight > Math.max(last.gone, last.come)) return;
      result.fill(-1, last.from, last.to);
      kept.pop();
      gone += last.gone + last.weight;
      come += last.come + last.weight;
    }
  };
  while (i < found.length) {
    if (found[i] === -1) {
      gone += weigh(i++);
      continue;
    }
    while (other < found[i]!) come += weighOther(other++);
    settle();
    const from = i;
    let weight = 0;
    for (; i < found.length && found[i] === other; i++, other++) weight += weigh(i);
    kept.push({ from, to: i, weight, gone, come });
    gone = come = 0;
  }
  while (other < length) come += weighOther(other++);
  settle();
  return result;
}

// Those that are not the same but alike: pairs in the same order that are together the most so. `likeness` is 0 for two that
// are not to be a pair. Of many, only those are looked at that are about as far into the one as into the other.
export function pairAlike(count: number, others: number, likeness: (a: number, b: number) => number): [number, number][] {
  if (!count || !others || count * others > MOST_PAIRS) return [];
  const width = others + 1, best = new Float64Array((count + 1) * width), like = new Float64Array(count * others);
  for (let i = count - 1; i >= 0; i--) {
    const near = (i * others) / count;
    for (let j = others - 1; j >= 0; j--) {
      const own = Math.abs(near - j) > REACH ? 0 : likeness(i, j);
      like[i * others + j] = own;
      best[i * width + j] = Math.max(best[(i + 1) * width + j]!, best[i * width + j + 1]!, own ? own + best[(i + 1) * width + j + 1]! : 0);
    }
  }
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < count && j < others; ) {
    const all = best[i * width + j]!, own = like[i * others + j]!;
    if (own && all === own + best[(i + 1) * width + j + 1]!) pairs.push([i++, j++]);
    else if (all === best[(i + 1) * width + j]) i++;
    else j++;
  }
  return pairs;
}
const REACH = 100, MOST_PAIRS = 4_000_000;
