// Picture filters that need the neighboring pixels. The mirrors outside the
// picture do not repeat the border pixel. Both passes work in straight RGBA.
type Pixels = Uint8ClampedArray | Uint8Array;

// These comparisons are all between bytes. The sign mask selects the
// smaller or larger value without branching on every sample of a noisy image.
const low = (a: number, b: number): number => b + ((a - b) & ((a - b) >> 31));
const high = (a: number, b: number): number => a - ((a - b) & ((a - b) >> 31));
const least = (a: number, b: number, c: number): number => low(low(a, b), c);
const most = (a: number, b: number, c: number): number => high(high(a, b), c);
const middle = (a: number, b: number, c: number): number => a + b + c - least(a, b, c) - most(a, b, c);

export function median(pixels: Pixels, width: number): void {
  const stride = width * 4, height = pixels.length / stride;
  if (width < 3 || height < 3 || !Number.isInteger(width) || !Number.isInteger(height)) return;
  // Slide a window of three sorted columns. The middle of nine is the
  // middle of the highest low, the lowest high and the middle of the middles.
  const run = (y: number, from: number, to: number): void => {
    const top = y === 0 ? stride : -stride, bottom = y === height - 1 ? -stride : stride;
    for (let channel = 0; channel < 3; channel++) {
      let i = y * stride + from * 4 + channel;
      const left = i + (from ? -4 : 4);
      const a = pixels[left + top]!, b = pixels[left]!, c = pixels[left + bottom]!;
      let lo = least(a, b, c), hi = most(a, b, c), mid = a + b + c - lo - hi;
      let above = pixels[i + top]!, below = pixels[i + bottom]!;
      const here = pixels[i]!;
      let lowAt = least(above, here, below), highAt = most(above, here, below), midAt = above + here + below - lowAt - highAt;
      for (let x = from; x < to; x++, i += 4) {
        const right = i + (x === width - 1 ? -4 : 4);
        const p = pixels[right + top]!, q = pixels[right]!, r = pixels[right + bottom]!;
        const nextLow = least(p, q, r), nextHigh = most(p, q, r), nextMid = p + q + r - nextLow - nextHigh;
        const value = middle(most(lo, lowAt, nextLow), middle(mid, midAt, nextMid), least(hi, highAt, nextHigh));
        pixels[i] = value;
        lo = least(above, value, below);
        hi = most(above, value, below);
        mid = above + value + below - lo - hi;
        above = p; below = r;
        lowAt = nextLow; midAt = nextMid; highAt = nextHigh;
      }
    }
  };
  // Visio writes each value back immediately, so the traversal is visible.
  run(0, 0, width);
  run(height - 1, 0, width);
  for (let y = height - 1; y >= 0; y--) { run(y, 0, 1); run(y, width - 1, width); }
  for (let y = height - 2; y > 0; y--) run(y, 1, width - 1);
}

// Keep just one row or column, with reflected ends, so both passes can
// overwrite the picture in place. The vertical pass goes from bottom to top.
export function convolve(pixels: Pixels, width: number, kernel: readonly number[]): void {
  const height = pixels.length / (4 * width), n = kernel.length;
  if (n < 2 || width < n || height < n || !Number.isInteger(width) || !Number.isInteger(height)) return;
  const divisor = kernel.reduce((a, b) => a + b, 0) || 1;
  const span = kernel.reduce((a, b) => a + Math.abs(b), 0) * 255;
  const before = Math.floor(n / 2), after = n - before - 1;
  const view = pixels.byteOffset % 4 ? new Uint8Array(pixels) : pixels;
  const words = new Uint32Array(view.buffer, view.byteOffset, width * height);
  const line = new Uint32Array(Math.max(width, height) + n - 1);

  // Accumulate two channels per word. A bias keeps negative coefficients
  // from borrowing across the 16-bit boundary, also for sharpening.
  const packed = span <= 0xffff && kernel.every(Number.isInteger);
  const weights = Int32Array.from(kernel);
  const bias = -kernel.reduce((sum, value) => sum + Math.min(value, 0), 0) * 255;
  const initial = bias * 0x10001;
  const table = new Uint8ClampedArray(packed ? span + 1 : 0);
  for (let i = 0; i < table.length; i++) table[i] = Math.floor((i - bias) / divisor);
  const pass = (start: number, count: number, stride: number): void => {
    for (let i = 0; i < count; i++) line[i + before] = words[start + i * stride]!;
    for (let i = 1; i <= before; i++) line[before - i] = line[before + i]!;
    for (let i = 1, last = before + count - 1; i <= after; i++) line[last + i] = line[last - i]!;
    for (let i = 0; i < count; i++) {
      if (!packed) {
        let pixel = 0;
        for (let shift = 0; shift < 32; shift += 8) {
          let sum = 0;
          for (let j = 0; j < n; j++) sum += ((line[i + j]! >>> shift) & 255) * kernel[j]!;
          pixel |= Math.min(255, Math.max(0, Math.floor(sum / divisor))) << shift;
        }
        words[start + i * stride] = pixel;
        continue;
      }
      let even = initial, odd = initial;
      for (let j = 0; j < n; j++) {
        const pixel = line[i + j]!, weight = weights[j]!;
        even += (pixel & 0xff00ff) * weight;
        odd += ((pixel >>> 8) & 0xff00ff) * weight;
      }
      words[start + i * stride] = table[even & 0xffff]! | table[odd & 0xffff]! << 8
        | table[even >>> 16]! << 16 | table[odd >>> 16]! << 24;
    }
  };
  for (let y = 0; y < height; y++) pass(y * width, width, 1);
  for (let x = 0; x < width; x++) pass((height - 1) * width + x, height, -width);
  if (view !== pixels) pixels.set(view);
}
