import type { ReadOptions } from './document/document.ts';
import { TooLarge } from './error.ts';

// How much a file may make of itself. A few thousand bytes can say that a picture has billions of pixels, that a row is
// there a million times, or stand for gigabytes of zeros; such a file is refused, or what is too much is left out with a
// warning, before it takes the memory of the page. Everything here is far more than real documents have. An application
// that knows better, such as a server with many users or one with little memory, sets its own before it opens files:
// `setLimits({ unpacked: 1e8 })`. In a worker they are to be set there.
export interface Limits {
  readonly unpacked: number;               // bytes that all of a file's compressed parts may come to together
  readonly ratio: number;                  // and how many times as large as the file they may be, once they are over 64 MB
  readonly elements: number;               // of XML or HTML in all parts of a file that are read as a whole, or paragraphs of an older format. The rows of large sheets are not
  readonly depth: number;                  // of elements within elements
  readonly repeated: number;               // cells of a sheet that are only there because the file says "so many times". In the tables of a text 20,000 at most
  readonly cells: number;                  // of all sheets of a workbook, with those that only have a format. See `GridBuilder` for what counts as several
  readonly pixels: number;                 // of a picture
}

export const LIMITS: Limits = { unpacked: 2 ** 31, ratio: 200, elements: 5_000_000, depth: 1000, repeated: 2 ** 20, cells: 2 ** 24, pixels: 2 ** 27 };

let limits = LIMITS;

export const limit = (name: keyof Limits): number => limits[name];

// Those that are not given stay as they are. `setLimits(LIMITS)` goes back to the beginning.
export function setLimits(wanted: Partial<Limits>): void {
  limits = { ...limits, ...wanted };
}

// How much there may still be in one file, counted over all of its parts and sheets, for many small ones take as much as a large one.
export class Allowance {
  readonly #what: 'elements' | 'cells';
  readonly #most: number;
  readonly #onTooLarge: (() => void) | undefined;
  #left: number;
  #isTold = false;

  constructor(what: 'elements' | 'cells', { onTooLarge }: Pick<ReadOptions, 'onTooLarge'> = {}) {
    [this.#what, this.#onTooLarge] = [what, onTooLarge];
    this.#left = this.#most = limit(what);
  }

  // Whether there is room for so many more. If there is not, the file is refused, unless somebody only wants to look at what came before.
  take(count = 1): boolean {
    this.#left -= count;
    if (this.#left >= 0) return true;
    if (!this.#onTooLarge) throw new TooLarge(`There are more than ${this.#most} ${this.#what} in the file`);
    if (!this.#isTold) this.#onTooLarge();
    this.#isTold = true;
    return false;
  }

  // What was taken and is gone again.
  give(count: number): void { this.#left += count; }
}
