// From coefficients to pixels and back: the transforms of JPEG XR (ITU-T T.832, 9.9.7 and 9.9.8, and annex D). They are made of steps that can each be
// undone exactly, so that nothing is lost by rounding. The names a, b, c, d are for the corners of a square, row by row.
type Values = Int32Array;
export type Samples = Int16Array | Int32Array;

// ---- parts, on some of the numbers of a small block ----

// Its own opposite.
function sums(v: Values, a: number, b: number, c: number, d: number, round: number): void {
  const p = v[a]! + v[d]!, q = v[b]! - v[c]!, half = (p - q + round) >> 1, r = half - v[d]!, s = half - v[c]!;
  v[a] = p - s;
  v[b] = q + r;
  v[c] = r;
  v[d] = s;
}

function turned(v: Values, a: number, b: number, c: number, d: number): void {
  let p = v[a]! - v[c]!, q = v[b]! + v[d]!, s = v[d]! - (q >> 1), r = v[c]! + ((p + 1) >> 1);
  p -= (3 * q + 4) >> 3;
  q += (3 * p + 4) >> 3;
  r -= (3 * s + 4) >> 3;
  s += (3 * r + 4) >> 3;
  r -= (q + 1) >> 1;
  s = ((p + 1) >> 1) - s;
  v[a] = p - s;
  v[b] = q + r;
  v[c] = r;
  v[d] = s;
}
function unturned(v: Values, a: number, b: number, c: number, d: number): void {
  let q = v[b]! - v[c]!, p = v[a]! + v[d]!, r = v[c]! + ((q + 1) >> 1), s = ((p + 1) >> 1) - v[d]!;
  q -= (3 * p + 4) >> 3;
  p += (3 * q + 4) >> 3;
  s -= (3 * r + 4) >> 3;
  r += (3 * s + 4) >> 3;
  s += q >> 1;
  r -= (p + 1) >> 1;
  v[a] = p + r;
  v[b] = q - s;
  v[c] = r;
  v[d] = s;
}

function turnedTwice(v: Values, a: number, b: number, c: number, d: number): void {
  const s = v[d]! + v[a]!, r = v[c]! - v[b]!, halfS = s >> 1, halfR = r >> 1;
  let p = v[a]! - halfS, q = v[b]! + halfR;
  p -= (3 * q + 3) >> 3;
  q += (3 * p + 3) >> 2;
  p -= (3 * q + 4) >> 3;
  q -= halfR;
  p += halfS;
  v[a] = p;
  v[b] = -q;
  v[c] = -(r + q);
  v[d] = s - p;
}
function unturnedTwice(v: Values, a: number, b: number, c: number, d: number): void {
  const s = v[d]! + v[a]!, r = v[b]! - v[c]!, halfS = s >> 1, halfR = r >> 1;
  let p = v[a]! - halfS, q = halfR - v[b]!;
  p += (3 * q + 4) >> 3;
  q -= (3 * p + 3) >> 2;
  p += (3 * q + 3) >> 3;
  q -= halfR;
  p += halfS;
  v[a] = p;
  v[b] = q;
  v[c] = r + q;
  v[d] = s - p;
}

// ---- blocks of 4 by 4 ----

const PLACES = [0, 8, 4, 13, 2, 15, 3, 14, 1, 12, 5, 9, 7, 11, 6, 10]; // where in the transform a coefficient goes
const block = new Int32Array(16);

// The first number is at `at`, the next one in the row `right` further, the next row `below`.
export function toPixels(samples: Samples, at: number, right: number, below: number): void {
  const v = block;
  for (let i = 0; i < 16; i++) v[PLACES[i]!] = samples[at + (i & 3) * right + (i >> 2) * below]!;
  sums(v, 0, 1, 4, 5, 1);
  turned(v, 2, 3, 6, 7);
  turned(v, 8, 12, 9, 13);
  turnedTwice(v, 10, 11, 14, 15);
  outerSums(v);
  for (let i = 0; i < 16; i++) samples[at + (i & 3) * right + (i >> 2) * below] = v[i]!;
}

export function toCoefficients(samples: Samples, at: number, right: number, below: number): void {
  const v = block;
  for (let i = 0; i < 16; i++) v[i] = samples[at + (i & 3) * right + (i >> 2) * below]!;
  outerSums(v);
  sums(v, 0, 1, 4, 5, 1);
  unturned(v, 2, 3, 6, 7);
  unturned(v, 8, 12, 9, 13);
  unturnedTwice(v, 10, 11, 14, 15);
  for (let i = 0; i < 16; i++) samples[at + (i & 3) * right + (i >> 2) * below] = v[PLACES[i]!]!;
}

function outerSums(v: Values): void {
  sums(v, 0, 3, 12, 15, 0);
  sums(v, 5, 6, 9, 10, 0);
  sums(v, 1, 2, 13, 14, 0);
  sums(v, 4, 7, 8, 11, 0);
}

// The averages of the blocks of a color that is half as wide, 2 by 2 or 2 by 4 of them.
export function halfToPixels(samples: Samples, at: number, right: number, below: number, rows: number): void {
  const v = block, count = 2 * rows;
  for (let i = 0; i < count; i++) v[i] = samples[at + (i & 1) * right + (i >> 1) * below]!;
  if (rows === 4) {
    v[0]! -= (v[4]! + 1) >> 1;
    v[4]! += v[0]!;
    sums(v, 4, 6, 5, 7, 0);
    swap(v, 5, 6);
  }
  sums(v, 0, 1, 2, 3, 0);
  swap(v, 1, 2);
  for (let i = 0; i < count; i++) samples[at + (i & 1) * right + (i >> 1) * below] = v[i]!;
}
const swap = (v: Values, i: number, j: number): void => {
  const before = v[i]!;
  v[i] = v[j]!;
  v[j] = before;
};

// ---- across the edges of blocks ----

const rotated = (v: Values, a: number, b: number): void => {
  v[a]! -= (v[b]! + 1) >> 1;
  v[b]! += (v[a]! + 1) >> 1;
};
const scaled = (v: Values, a: number, b: number, isOld: boolean): void => {
  let p = v[a]! + v[b]!, q = (p >> 1) - v[b]!;
  p += ((3 * q) >> 3) - (isOld ? q >> 7 : 0);
  q += (3 * p) >> 4;
  v[a] = p;
  v[b] = q + (isOld ? p >> 9 : (p >> 7) - (p >> 10));
};

function smoothSquare(samples: Samples, at: number, right: number, below: number, isOld: boolean): void {
  const v = block;
  for (let i = 0; i < 16; i++) v[i] = samples[at + (i & 3) * right + (i >> 2) * below]!;
  outerSums(v);
  rotated(v, 13, 12);
  rotated(v, 9, 8);
  rotated(v, 7, 3);
  rotated(v, 6, 2);
  smoothCorner(v);
  scaled(v, 0, 15, isOld);
  scaled(v, 1, 14, isOld);
  scaled(v, 4, 11, isOld);
  scaled(v, 5, 10, isOld);
  smoothSums(v, 0, 3, 12, 15);
  smoothSums(v, 1, 2, 13, 14);
  smoothSums(v, 4, 7, 8, 11);
  smoothSums(v, 5, 6, 9, 10);
  for (let i = 0; i < 16; i++) samples[at + (i & 3) * right + (i >> 2) * below] = v[i]!;
}

function smoothCorner(v: Values): void {
  const s = v[15]! + v[10]!, r = v[14]! - v[11]!, halfS = s >> 1, halfR = r >> 1;
  let p = v[10]! - halfS, q = v[11]! + halfR;
  p -= (3 * q + 6) >> 3;
  q += (3 * p + 2) >> 2;
  p -= (3 * q + 4) >> 3;
  q -= halfR;
  p += halfS;
  v[10] = p;
  v[11] = q;
  v[14] = r + q;
  v[15] = s - p;
}

function smoothSums(v: Values, a: number, b: number, c: number, d: number): void {
  const q = v[b]! - v[c]!, p = v[a]! + ((3 * v[d]! + 4) >> 3), r = v[d]! - (q >> 1), s = ((p - q) >> 1) - v[c]!;
  v[a] = p - s;
  v[b] = q + r;
  v[c] = r;
  v[d] = s;
}

// Four numbers in a line, or those of a corner.
function smoothFour(samples: Samples, first: number, second: number, third: number, fourth: number): void {
  const v = block;
  let p = samples[first]! + samples[fourth]!, q = samples[second]! + samples[third]!;
  v[0] = p;
  v[1] = q;
  v[3] = samples[fourth]! - ((p + 1) >> 1);
  v[2] = samples[third]! - ((q + 1) >> 1);
  scaled(v, 0, 3, false);
  scaled(v, 1, 2, false);
  p = v[0]! + ((3 * v[3]! + 4) >> 3);
  q = v[1]! + ((3 * v[2]! + 4) >> 3);
  const s = v[3]! - (p >> 1), r = v[2]! - (q >> 1);
  p += s;
  q += r;
  v[3] = -s;
  v[2] = -r;
  rotated(v, 2, 3);
  const last = v[3]! + ((p + 1) >> 1), next = v[2]! + ((q + 1) >> 1);
  samples[first] = p - last;
  samples[second] = q - next;
  samples[third] = next;
  samples[fourth] = last;
}

// What the first pictures of this kind have in its place: the standard only says that they differ, by a number in their header. This was
// measured, and is right to one of 255.
const WIDER = 1.2055 / 2, NARROWER = 0.8295 / 2;
function smoothFourOld(samples: Samples, first: number, second: number, third: number, fourth: number): void {
  const p = (samples[first]! + samples[fourth]!) * WIDER, q = (samples[second]! + samples[third]!) * WIDER;
  const s = (samples[fourth]! - samples[first]!) * NARROWER, r = (samples[third]! - samples[second]!) * NARROWER, next = r - s / 2, last = s + next / 2;
  samples[first] = Math.round(p - last);
  samples[second] = Math.round(q - next);
  samples[third] = Math.round(q + next);
  samples[fourth] = Math.round(p + last);
}

// Smooths what the transform did to each block by itself: 4 by 4 numbers around each corner where blocks meet, and four in a line along the
// edges of the picture.
export function smooth(samples: Samples, at: number, right: number, below: number, width: number, height: number, isOld: boolean): void {
  const place = (x: number, y: number): number => at + x * right + y * below, four = isOld ? smoothFourOld : smoothFour;
  for (let y = 2; y < height - 2; y += 4) for (let x = 2; x < width - 2; x += 4) smoothSquare(samples, place(x, y), right, below, isOld);
  for (const x of [0, 1, width - 2, width - 1]) for (let y = 2; y < height - 2; y += 4) four(samples, place(x, y), place(x, y + 1), place(x, y + 2), place(x, y + 3));
  for (const y of [0, 1, height - 2, height - 1]) for (let x = 2; x < width - 2; x += 4) four(samples, place(x, y), place(x + 1, y), place(x + 2, y), place(x + 3, y));
  if (isOld) return;
  for (const y of [0, height - 2]) for (const x of [0, width - 2]) smoothFour(samples, place(x, y), place(x + 1, y), place(x, y + 1), place(x + 1, y + 1));
}

// The same for the averages of colors of half the width, where blocks are 2 by 2.
export function smoothHalf(samples: Samples, at: number, right: number, below: number, width: number, height: number): void {
  const place = (x: number, y: number): number => at + x * right + y * below;
  const corners = [0, height - 1].flatMap((y) => [[place(0, y), place(1, y)], [place(width - 1, y), place(width - 2, y)]] as const);
  for (const [corner, beside] of corners) samples[corner]! -= samples[beside]!;
  for (let y = 1; y < height - 1; y += 2) for (let x = 1; x < width - 1; x += 2) smoothFourOfHalf(samples, place(x, y), place(x + 1, y), place(x, y + 1), place(x + 1, y + 1));
  for (const x of [0, width - 1]) for (let y = 1; y < height - 1; y += 2) smoothTwo(samples, place(x, y), place(x, y + 1));
  for (const y of [0, height - 1]) for (let x = 1; x < width - 1; x += 2) smoothTwo(samples, place(x, y), place(x + 1, y));
  for (const [corner, beside] of corners) samples[corner]! += samples[beside]!;
}

function smoothTwo(samples: Samples, first: number, second: number): void {
  let p = samples[first]!, q = samples[second]!;
  q += (p + 2) >> 2;
  p += ((q + 1) >> 1) + (q >> 5) + (q >> 9) + (q >> 13);
  q += (p + 2) >> 2;
  samples[first] = p;
  samples[second] = q;
}

function smoothFourOfHalf(samples: Samples, a: number, b: number, c: number, d: number): void {
  let p = samples[a]! + samples[d]!, q = samples[b]! + samples[c]!, s = samples[d]! - ((p + 1) >> 1), r = samples[c]! - ((q + 1) >> 1);
  q += (p + 2) >> 2;
  p += ((q + 1) >> 1) + (q >> 5) + (q >> 9) + (q >> 13);
  q += (p + 2) >> 2;
  s += (p + 1) >> 1;
  r += (q + 1) >> 1;
  samples[a] = p - s;
  samples[b] = q - r;
  samples[c] = r;
  samples[d] = s;
}
