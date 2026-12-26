// JPEG XR pictures, read and written. Loaded only when a document has one or needs one.
import type { Raster } from '../raster.ts';
import { readJxr } from './read.ts';
import { writeJxr } from './write.ts';

export const JXR = 'image/vnd.ms-photo';

export function decodeJxr(data: Uint8Array): Raster | undefined {
  try {
    return readJxr(data);
  } catch (error) {
    if (error instanceof RangeError) return undefined; // damaged, or not such a picture
    throw error;
  }
}

export const encodeJxr = writeJxr;
