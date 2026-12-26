// What a file can make of itself by having the same thing in many places.
import { ExcessError, type Inflater, mostFrom, zlibInflater } from './inflate.ts';

// Thousands of references can lead to one part of a package, a slide or a chart, which is read for every one of them. So whatever is
// read more than once may come to no more than some times all that is there.
export class Repeats {
  #first = 0;
  #again = 0;

  count(length: number, isAgain: boolean): void {
    if (isAgain) this.#again += 1000 + length; else this.#first += length; // small ones take their time as well
    if (this.#again > 2 ** 23 + 8 * this.#first) throw new ExcessError('One part is in too many places');
  }
}

// How much may be taken out of a file whose parts say themselves where they are, as in the old binary formats. In a few thousand
// bytes a thousand entries can lead to one and the same picture, or to places within each other. Zip archives and compound
// files count for themselves (`zip.ts`, `cfb.ts`).
export class Room {
  #left: number;

  // Of a file of so many bytes; without its size as much as a file may unpack to at all.
  constructor(fileSize = Infinity) { this.#left = mostFrom(fileSize); }

  // Counts what is taken, and throws once that is too much.
  take(length: number): void {
    this.#left -= length;
    if (this.#left < 0) throw new ExcessError('The parts of the file lie within one another');
  }

  unzlib(source: Uint8Array, size?: number): Uint8Array<ArrayBuffer> {
    let inflater: Inflater | undefined;
    try {
      inflater = zlibInflater(source, size, Math.max(0, Math.min(this.#left, mostFrom(source.length))));
      return inflater.run();
    } catch (error) {
      if (error instanceof ExcessError) this.#left = 0; // or the next one would try as long
      throw error;
    } finally { this.#left -= inflater?.length ?? 0; }
  }
}
