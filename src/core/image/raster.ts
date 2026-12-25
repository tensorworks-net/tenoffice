// Pixels, as the decoders give them and the PNG encoder takes them.
export interface Raster {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array<ArrayBuffer>;  // red, green, blue, alpha (not multiplied in), from the top left
}

// More than a page scanned at 600 dpi. What claims to be larger is damaged, or meant to do damage.
const MOST_PIXELS = 1 << 26;

// `packed` is how many bytes it comes from, if none of them can stand for more than a run of 512 pixels.
export function createRaster(width: number, height: number, packed = Infinity): Raster {
  checkSize(width, height);
  if (width * height > (packed + 256) * 512) throw new RangeError('Most of the picture is missing');
  return { width, height, data: new Uint8Array(width * height * 4) };
}

export function checkSize(width: number, height: number): void {
  if (!(width > 0 && height > 0 && width * height <= MOST_PIXELS)) throw new RangeError(`Not the size of a picture: ${width} × ${height}`);
}

// Each pixel as one number, 0xAABBGGRR, which is much faster to go through than four. What is written there is in the
// picture, unless it came from somewhere else and lies askew in memory.
export const pixelsOf = ({ data }: Raster): Int32Array =>
  (data.byteOffset % 4 ? new Int32Array(data.slice().buffer) : new Int32Array(data.buffer, data.byteOffset, data.length >> 2));

// A part of it. What lies outside stays transparent.
export function cropRaster(raster: Raster, x: number, y: number, width: number, height: number): Raster {
  if (x === 0 && y === 0 && width === raster.width && height === raster.height) return raster;
  const part = createRaster(width, height, raster.data.length);
  const left = Math.max(0, -x), right = Math.min(width, raster.width - x);
  for (let row = Math.max(0, -y); row < Math.min(height, raster.height - y) && left < right; row++) {
    const from = (row + y) * raster.width + x;
    part.data.set(raster.data.subarray((from + left) * 4, (from + right) * 4), (row * width + left) * 4);
  }
  return part;
}

// Upright, if the camera or scanner was held as the EXIF orientation says.
export function turnRaster(raster: Raster, orientation: number): Raster {
  if (!(orientation > 1 && orientation <= 8)) return raster;
  const { width, height } = raster, onSide = orientation > 4, fromRight = [2, 3, 7, 8].includes(orientation), fromBottom = [3, 4, 6, 7].includes(orientation);
  const turned = createRaster(onSide ? height : width, onSide ? width : height);
  const from = new Uint32Array(raster.data.buffer, raster.data.byteOffset, width * height), to = new Uint32Array(turned.data.buffer);
  for (let y = 0, at = 0; y < height; y++) {
    const row = fromBottom ? height - 1 - y : y;
    for (let x = 0; x < width; x++, at++) {
      const column = fromRight ? width - 1 - x : x;
      to[onSide ? column * height + row : row * width + column] = from[at]!;
    }
  }
  return turned;
}
