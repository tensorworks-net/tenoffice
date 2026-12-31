// Expand a binary silhouette by a disk. Stamping copies around a circle
// leaves gaps between the copies of fine pen strokes and small dots.
// Use the image itself for the vertical distances. For each column of a
// scan line, only its nearest ink can contribute the widest horizontal
// interval. Two counters per interval suffice even for large radii.
export function expandMask(image: Pick<ImageData, 'width' | 'height' | 'data'>, radius: number, threshold: number, invert: boolean): void {
  const { width, height, data } = image;
  const pixels = new Uint32Array(data.buffer, data.byteOffset, width * height);
  const n = Math.min(Math.hypot(width, height), Math.max(0, radius)), limit = Math.floor(n);
  const reach = new Uint32Array(limit + 1);
  for (let d = 0; d <= limit; d++) reach[d] = Math.floor(Math.sqrt(n * n - d * d));
  const far = limit + 1;
  for (let i = 0; i < pixels.length; i++) {
    pixels[i] = (data[i * 4 + 3]! > threshold) !== invert ? 0 : i < width ? far : pixels[i - width]! + 1;
  }
  const below = new Uint32Array(width).fill(far), count = new Int32Array(width + 1);
  for (let start = pixels.length - width; start >= 0; start -= width) {
    for (let x = 0; x < width; x++) {
      const distance = below[x] = Math.min(pixels[start + x]!, below[x]! + 1);
      if (distance > limit) continue;
      const half = reach[distance]!;
      count[Math.max(0, x - half)]!++;
      count[Math.min(width, x + half + 1)]!--;
    }
    count[width] = 0;
    let active = 0;
    for (let x = 0; x < width; x++) {
      active += count[x]!;
      count[x] = 0;
      pixels[start + x] = active ? 0xffffffff : 0;
    }
  }
}
