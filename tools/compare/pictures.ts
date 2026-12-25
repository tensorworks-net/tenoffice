// How alike two renderings of a page look. Letters whose edges are smoothed differently, or that stand half a pixel
// off, must not count, and white paper must not count as success. So both are made half as large and blurred, and what
// is compared is the ink: how much each differs from the page's most frequent color.

export interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray | Uint8Array; // red, green, blue, alpha
}

// Of the ink that is in either, the share that is in both: 1 for the same picture, about 0.4 for text that is
// elsewhere, 0 for nothing in common.
export function likeness(ours: Pixels, theirs: Pixels): number {
  const width = Math.floor(theirs.width / 2), height = Math.floor(theirs.height / 2);
  if (!width || !height) return 1;
  const a = halved(ours, width, height), b = halved(theirs, width, height);
  const paper = mostFrequent(b);
  let both = 0, either = 0;
  for (let channel = 0; channel < 3; channel++) {
    const inkA = ink(a, channel, paper[channel]!), inkB = ink(b, channel, paper[channel]!);
    blur(inkA, width, height);
    blur(inkB, width, height);
    for (let i = 0; i < inkA.length; i++) {
      const x = inkA[i]!, y = inkB[i]!;
      // Lighter than the paper and darker than it are not the same ink.
      if (x > 0 === y > 0) {
        both += Math.min(Math.abs(x), Math.abs(y));
        either += Math.max(Math.abs(x), Math.abs(y));
      } else either += Math.abs(x) + Math.abs(y);
    }
  }
  // An almost empty page is judged by what little there is, but not by noise.
  const noise = width * height * 0.02;
  return (both + noise) / (either + noise);
}

// Of the ink in both, the share that has nothing like it in the other picture within a point or so: a line that is
// missing, a fill of another color, text that is elsewhere. Unlike `likeness` it does not mind small displacements, and
// so says whether someone would see a difference: 0 if not. With a larger `reach` (in steps of two pixels) it also
// forgives what is a little elsewhere, and only minds what is not there at all.
export function strangeness(ours: Pixels, theirs: Pixels, reach = 1): number {
  const width = Math.floor(theirs.width / 2), height = Math.floor(theirs.height / 2);
  if (!width || !height) return 0;
  const a = halved(ours, width, height), b = halved(theirs, width, height);
  const paper = mostFrequent(b);
  let strange = 0, all = 0;
  for (let channel = 0; channel < 3; channel++) {
    const inkA = ink(a, channel, paper[channel]!), inkB = ink(b, channel, paper[channel]!);
    blur(inkA, width, height);
    blur(inkB, width, height);
    for (const [one, other] of [[inkA, inkB], [inkB, inkA]] as const) {
      let most = other, least = other;
      for (let step = 0; step < reach; step++) {
        most = extreme(most, width, height, Math.max);
        least = extreme(least, width, height, Math.min);
      }
      for (let i = 0; i < one.length; i++) {
        const value = one[i]!;
        all += Math.abs(value);
        strange += value > 0 ? Math.max(0, value - Math.max(0, most[i]!) * ALLOWANCE) : Math.max(0, Math.min(0, least[i]!) * ALLOWANCE - value);
      }
    }
  }
  return strange / (all + width * height * 0.02);
}
const ALLOWANCE = 1.3;                     // a thin line is lighter or darker by where it falls between the pixels

// The largest or smallest value of each pixel and the eight around it.
function extreme(values: Float32Array, width: number, height: number, pick: (a: number, b: number) => number): Float32Array {
  const across = values.slice(), result = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const x = i % width;
    if (x) across[i] = pick(across[i]!, values[i - 1]!);
    if (x < width - 1) across[i] = pick(across[i]!, values[i + 1]!);
  }
  for (let i = 0; i < values.length; i++) {
    let value = across[i]!;
    if (i >= width) value = pick(value, across[i - width]!);
    if (i < width * (height - 1)) value = pick(value, across[i + width]!);
    result[i] = value;
  }
  return result;
}

// To the size given, whatever the picture's own is; what it lacks is white.
function halved({ width, height, data }: Pixels, across: number, down: number): Uint8Array {
  const result = new Uint8Array(across * down * 3).fill(255);
  for (let y = 0; y < Math.min(down, height >> 1); y++) {
    for (let x = 0; x < Math.min(across, width >> 1); x++) {
      const from = (y * 2 * width + x * 2) * 4, below = from + width * 4, to = (y * across + x) * 3;
      for (let i = 0; i < 3; i++) result[to + i] = (data[from + i]! + data[from + 4 + i]! + data[below + i]! + data[below + 4 + i]!) >> 2;
    }
  }
  return result;
}

function mostFrequent(pixels: Uint8Array): readonly number[] {
  const counts = new Map<number, number>();
  let best = 0xffffff, most = 0;
  for (let at = 0; at < pixels.length; at += 21) {      // every seventh
    const color = (pixels[at]! << 16) | (pixels[at + 1]! << 8) | pixels[at + 2]!;
    const count = (counts.get(color) ?? 0) + 1;
    counts.set(color, count);
    if (count > most) [best, most] = [color, count];
  }
  return [best >> 16, (best >> 8) & 255, best & 255];
}

function ink(pixels: Uint8Array, channel: number, paper: number): Float32Array {
  const result = new Float32Array(pixels.length / 3);
  for (let i = 0, at = channel; i < result.length; i++, at += 3) {
    const value = paper - pixels[at]!;
    result[i] = Math.abs(value) > SAME ? value : 0;
  }
  return result;
}
const SAME = 3;                            // of 255: what nobody sees, though a whole page of it would add up

// The mean of 3 by 3, twice.
function blur(values: Float32Array, width: number, height: number): void {
  const line = new Float32Array(Math.max(width, height) + 2);
  const run = (start: number, step: number, count: number) => {
    for (let i = 0; i < count; i++) line[i + 1] = values[start + i * step]!;
    line[0] = line[1]!;
    line[count + 1] = line[count]!;
    for (let i = 0; i < count; i++) values[start + i * step] = (line[i]! + line[i + 1]! + line[i + 2]!) / 3;
  };
  for (let times = 0; times < 2; times++) {
    for (let y = 0; y < height; y++) run(y * width, 1, width);
    for (let x = 0; x < width; x++) run(x, width, height);
  }
}

// Both in one picture: what only the reference has is blue, what only we have is orange, what both have is gray.
export function overlay(ours: Pixels, theirs: Pixels): Pixels {
  const width = Math.max(ours.width, theirs.width), height = Math.max(ours.height, theirs.height);
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const gray = ({ width, height, data }: Pixels, x: number, y: number) => {
    const at = (y * width + x) * 4;
    return x < width && y < height ? data[at]! * 0.3 + data[at + 1]! * 0.59 + data[at + 2]! * 0.11 : 255;
  };
  for (let y = 0, at = 0; y < height; y++) {
    for (let x = 0; x < width; x++, at += 4) {
      const our = gray(ours, x, y), their = gray(theirs, x, y);
      data[at] = their;
      data[at + 1] = (our + their) / 2;
      data[at + 2] = our;
    }
  }
  return { width, height, data };
}
