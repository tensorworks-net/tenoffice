// How much a file may make of itself. A few thousand bytes can say that a picture has billions of pixels, that a row is
// there a million times, or stand for gigabytes of zeros; such a file is refused, or what is too much is left out with a
// warning, before it takes the memory of the page. Everything here is far more than real documents have. An application
// that knows better, such as a server with many users or one with little memory, sets its own before it opens files:
// `setLimits({ unpacked: 1e8 })`. In a worker they are to be set there.
export interface Limits {
  readonly unpacked: number;               // bytes that all of a file's compressed parts may come to together
  readonly ratio: number;                  // and how many times as large as the file they may be, once they are over 64 MB
  readonly elements: number;               // of XML or HTML in a part that is read as a whole. The rows of large sheets are not
  readonly depth: number;                  // of elements within elements
  readonly repeated: number;               // cells of a sheet that are only there because the file says "so many times". In the tables of a text 20,000 at most
  readonly pixels: number;                 // of a picture
}

export const LIMITS: Limits = { unpacked: 2 ** 31, ratio: 200, elements: 5_000_000, depth: 1000, repeated: 2 ** 20, pixels: 2 ** 27 };

let limits = LIMITS;

export const limit = (name: keyof Limits): number => limits[name];

// Those that are not given stay as they are. `setLimits(LIMITS)` goes back to the beginning.
export function setLimits(wanted: Partial<Limits>): void {
  limits = { ...limits, ...wanted };
}
