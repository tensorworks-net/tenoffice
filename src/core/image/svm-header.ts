// StarView metafiles, which StarOffice, OpenOffice.org and LibreOffice keep as previews of charts and other objects: how
// large one is, and how its records are packed. There is no specification but LibreOffice's code that reads them.
import { IDENTITY, type Matrix } from '../paint/scene.ts';
import { ascii } from './jpeg.ts';
import { Reader } from './reader.ts';

export interface SvmHeader {
  readonly width: number;                  // points
  readonly height: number;
  readonly mapping: Matrix;                // the units of the file to points
  readonly count: number;                  // of the records that follow
}

export const isSvm = (data: Uint8Array): boolean => ascii(data, 0, 6) === 'VCLMTF';

// Whatever may get more to it in later versions begins with its version and its length, so that old readers can pass over
// what they do not know.
export function versioned(reader: Reader): { readonly version: number; readonly reader: Reader } {
  const version = reader.u16(), length = reader.u32();
  return { version, reader: reader.sub(Math.min(length, reader.left)) };
}

export function readSvmHeader(file: Reader): SvmHeader {
  const { reader } = versioned(file.skip(6));
  // Its origin is where the picture's top left corner is, though in all other mappings it is where the zero point is.
  const { matrix: [a, , , d, x, y] } = readMapping(reader.skip(4));
  return { width: reader.i32() * a, height: reader.i32() * d, mapping: [a, 0, 0, d, -x, -y], count: reader.u32() };
}

const INCH = 72, PIXEL = 72 / 96, RELATIVE = 13;
// The units of coordinates: 1/100, 1/10, 1 and 10 mm, 1/1000, 1/100, 1/10 and 1 inch, points, twips, pixels, and two that
// go by the font of the user interface.
const UNITS = [INCH / 2540, INCH / 254, INCH / 25.4, INCH / 2.54, INCH / 1000, INCH / 100, INCH / 10, INCH, 1, 1 / 20, PIXEL, PIXEL, PIXEL];

// How coordinates become points, or, if `relative`, those that were in force before.
export function readMapping(from: Reader): { readonly matrix: Matrix; readonly relative: boolean } {
  const { reader } = versioned(from);
  const unit = reader.u16(), x = reader.i32(), y = reader.i32(), across = reader.i32() / reader.i32(), down = reader.i32() / reader.i32(), simple = reader.u8();
  const size = UNITS[unit] ?? 1, relative = unit === RELATIVE;
  const usable = (scale: number) => Number.isFinite(scale) && Math.abs(scale) > 1e-6 && Math.abs(scale) < 1e6;
  if (simple || !usable(across) || !usable(down)) return { matrix: relative ? IDENTITY : [size, 0, 0, size, 0, 0], relative };
  return { matrix: [size * across, 0, 0, size * down, x * size * across, y * size * down], relative };
}
