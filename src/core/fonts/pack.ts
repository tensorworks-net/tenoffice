// The index of a directory of fonts for the web, which tools/fonts/pack.ts writes and web.ts reads: which families there
// are, which characters are in which of their files, and what layout has to know before those are there.

export interface FontPack {
  readonly version: string;                // the directory with the files, which never change: they may be kept for good
  // Of characters, in hexadecimal: '20-7e a0-ff'. '3+100-17f' has those of set 3 as well.
  readonly sets: readonly string[];
  // How fonts are divided: the number of the set for each piece. Many fonts are divided alike.
  readonly covers: readonly Readonly<Record<string, number>>[];
  // Pieces of which every character is looked for among this many files: `<version>/<piece>.json` says in which each is.
  readonly slices: Readonly<Record<string, number>>;
  readonly families: Readonly<Record<string, Readonly<Partial<Record<FaceStyle, PackedFace>>>>>;
  // Files that say how words are divided, by language: 'de', 'en-GB'.
  readonly hyphens?: Readonly<Record<string, string>>;
  readonly names?: boolean;                // whether there is a file with the names of the fonts, each written in itself
}

// By name, how wide it is and its outlines as SVG has them, from the start of its baseline. The font is NAME_SIZE units large.
export type DrawnNames = Readonly<Record<string, readonly [width: number, path: string]>>;
export const NAME_SIZE = 100;

export type FaceStyle = 'r' | 'b' | 'i' | 'z'; // regular, bold, italic, both

// Its measures as text (nothing if they are those of the regular one), and how wide the letters are, in units of the font: each of WIDTH_CHARACTERS, two digits for one as
// in office-fonts.ts, or how wide the small ones are on average.
export type PackedFace = readonly [cover: number, measures: string, widths: string | number];

// The file of a piece, and of a slice of one.
export const fileOf = ({ version }: Pick<FontPack, 'version'>, family: string, style: FaceStyle, piece: string, slice?: number): string =>
  `${version}/${slugOf(family)}/${style}-${piece}${slice === undefined ? '' : `-${slice}`}.woff`;
export const slicesFile = ({ version }: Pick<FontPack, 'version'>, piece: string): string => `${version}/${piece}.json`;
export const namesFile = ({ version }: Pick<FontPack, 'version'>): string => `${version}/names.json`;
export const hyphensFile = ({ version }: Pick<FontPack, 'version'>, name: string): string => `${version}/${name}`;
const slugOf = (family: string): string => family.toLowerCase().replace(/[^a-z\d]+/g, '-');

// ---- sets of characters ----

type Range = readonly [first: number, last: number];

export class CharacterSet {
  private readonly ranges: readonly Range[];
  private readonly base: CharacterSet | undefined;

  constructor(ranges: readonly Range[], base?: CharacterSet) {
    this.ranges = ranges;
    this.base = base;
  }

  has(code: number): boolean {
    let low = 0, high = this.ranges.length - 1;
    while (low <= high) {
      const middle = (low + high) >> 1, [first, last] = this.ranges[middle]!;
      if (code < first) high = middle - 1;
      else if (code > last) low = middle + 1;
      else return true;
    }
    return this.base?.has(code) ?? false;
  }

  *[Symbol.iterator](): Generator<number> {
    if (this.base) yield* this.base;
    for (const [first, last] of this.ranges) for (let code = first; code <= last; code++) yield code;
  }

  includes(other: CharacterSet): boolean {
    return this === other || (this.base?.includes(other) ?? false);
  }
}

export function readSets({ sets }: Pick<FontPack, 'sets'>): CharacterSet[] {
  const read: CharacterSet[] = [];
  for (const text of sets) {
    const [, base, ranges] = /^(?:(\d+)\+)?(.*)$/.exec(text)!;
    read.push(new CharacterSet(readRanges(ranges!), base === undefined ? undefined : read[Number(base)]));
  }
  return read;
}
const readRanges = (text: string): Range[] => text.split(' ').filter(Boolean).map((range) => {
  const [first, last = first] = range.split('-').map((hex) => Number.parseInt(hex, 16));
  return [first!, last!];
});

const rangesOf = (codes: Iterable<number>): Range[] => {
  const ranges: [number, number][] = [];
  for (const code of [...codes].sort((a, b) => a - b)) {
    const last = ranges.at(-1);
    if (last && code <= last[1] + 1) last[1] = code;
    else ranges.push([code, code]);
  }
  return ranges;
};
const writeRanges = (ranges: readonly Range[]): string => ranges.map(([first, last]) => `${first.toString(16)}${last > first ? `-${last.toString(16)}` : ''}`).join(' ');
// As CSS writes it.
export const unicodeRange = (codes: Iterable<number>): string => writeRanges(rangesOf(codes)).split(' ').map((range) => `U+${range}`).join();

// `mayBridge`: whether what is between two of its characters may be said to be in the set, though it is not.
export function writeSet(codes: Iterable<number>, base?: number, mayBridge: (first: number, last: number) => boolean = () => false): string {
  const ranges: [number, number][] = [];
  for (const [first, last] of rangesOf(codes)) {
    const before = ranges.at(-1);
    if (before && mayBridge(before[1] + 1, first - 1)) before[1] = last;
    else ranges.push([first, last]);
  }
  return `${base === undefined ? '' : `${base}+`}${writeRanges(ranges)}`;
}

// ---- the slices of a piece ----

export interface Slices {
  readonly characters: string;             // as a set, with some that are in none
  readonly slices: string;                 // the slice of each, one sign for one: thousands of characters take 6 KB this way
}

const NONE = '!', GAP = 64;
const FIRST = 0x23, BACKSLASH = 0x5c, LAST = 0x7e, SECOND = 0xa1; // what JSON writes as it is
const signOf = (slice: number): string => {
  const code = FIRST + slice + (FIRST + slice >= BACKSLASH ? 1 : 0);
  return String.fromCharCode(code <= LAST ? code : code - LAST - 1 + SECOND);
};

export function writeSlices(slices: readonly (readonly number[])[]): Slices {
  const signs = new Map(slices.flatMap((codes, i) => codes.map((code) => [code, signOf(i)] as const))), characters = writeSet(signs.keys(), undefined, (first, last) => last - first < GAP);
  return { characters, slices: readRanges(characters).flatMap(([first, last]) => Array.from({ length: last - first + 1 }, (_, i) => signs.get(first + i) ?? NONE)).join('') };
}

export function readSlices({ characters, slices }: Slices, count: number): CharacterSet[] {
  const numbers = new Map(Array.from({ length: count }, (_, i) => [signOf(i), i])), codes = Array.from({ length: count }, (): number[] => []);
  let at = 0;
  for (const [first, last] of readRanges(characters)) for (let code = first; code <= last; code++) codes[numbers.get(slices[at++]!) ?? -1]?.push(code);
  return codes.map((own) => new CharacterSet(rangesOf(own)));
}
