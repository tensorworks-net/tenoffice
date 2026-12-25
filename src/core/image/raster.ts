// Pixels, as the decoders give them and the PNG encoder takes them.
export interface Raster {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array<ArrayBuffer>;  // red, green, blue, alpha (not multiplied in), from the top left
}

// More than a page scanned at 600 dpi. What claims to be larger is damaged, or meant to do damage.
const MOST_PIXELS = 1 << 26;

export function createRaster(width: number, height: number): Raster {
  checkSize(width, height);
  return { width, height, data: new Uint8Array(width * height * 4) };
}

export function checkSize(width: number, height: number): void {
  if (!(width > 0 && height > 0 && width * height <= MOST_PIXELS)) throw new RangeError(`Not the size of a picture: ${width} × ${height}`);
}

// A part of it. What lies outside stays transparent.
export function cropRaster(raster: Raster, x: number, y: number, width: number, height: number): Raster {
  if (x === 0 && y === 0 && width === raster.width && height === raster.height) return raster;
  const part = createRaster(width, height);
  const left = Math.max(0, -x), right = Math.min(width, raster.width - x);
  for (let row = Math.max(0, -y); row < Math.min(height, raster.height - y) && left < right; row++) {
    const from = (row + y) * raster.width + x;
    part.data.set(raster.data.subarray((from + left) * 4, (from + right) * 4), (row * width + left) * 4);
  }
  return part;
}
