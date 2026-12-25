// How the characters of a font are divided into files, so that a page loads only those it needs. A file has the letters
// of one script. Kerning ends where another file begins, so a larger set of letters of the same script contains the smaller
// one: Czech text takes `latin-2` alone, and not `latin` and the rest beside it.

export interface Piece {
  readonly name: string;
  readonly includes?: string | undefined;             // the piece whose characters it has too
  readonly characters: ReadonlySet<number>; // without those
}

export function parseRanges(text: string): Set<number> {
  const set = new Set<number>();
  for (const part of text.split(/[\s,]+/).filter(Boolean)) {
    const [first, last = first] = part.split('-').map((hex) => Number.parseInt(hex, 16));
    for (let code = first!; code <= last!; code++) set.add(code);
  }
  return set;
}

// 'latin' is Windows' Western character set with what else is common in documents in English: spaces, dashes, arrows, bullets, signs of
// mathematics. In 97 of 100 documents of the lab there is nothing else.
const ALPHABETS: readonly (readonly [name: string, ranges: string, includes?: string])[] = [
  ['latin', `20-7e a0-ff 131 152-153 160-161 178 17d-17e 192 2bb-2bc 2c6-2c7 2c9 2d8-2dd 2000-2015 2018-2022 2026-202f 2030 2032-2033 2039-203a 2044 2060
    2070 2074-2079 207f-2089 20ac 2113 2116-2117 2120 2122 2126 2190-2195 2202 2206 220f 2211-2212 2215 2219-221a 221e 222b 2248 2260 2264-2265
    25a0-25a1 25aa-25ab 25b2 25ba 25bc 25c4 25ca-25cb 25cf fb01-fb02 fffd`],
  ['latin-2', '100-17f 218-21b 300-304 306-30c 323 326-328 1e9e', 'latin'],
  ['vietnamese', '1a0-1a1 1af-1b0 309 1ea0-1ef9 20ab', 'latin-2'],
  ['latin-all', '180-24f 250-2ff 300-36f 1ab0-1aff 1d00-1dff 1e00-1eff 2000-20cf 2c60-2c7f a700-a7ff ab30-ab6f fb00-fb06', 'vietnamese'],
  ['greek', '370-3ff'], ['greek-all', '1f00-1fff', 'greek'],
  ['cyrillic', '400-45f 490-491'], ['cyrillic-all', '460-52f 1c80-1c8f 2de0-2dff a640-a69f', 'cyrillic'],
  ['armenian', '530-58f fb13-fb17'], ['hebrew', '590-5ff fb1d-fb4f'], ['arabic', '600-6ff 750-77f 870-8ff fb50-fdff fe70-feff 25cc'],
  ['syriac', '700-74f 860-86f'], ['thaana', '780-7bf'], ['nko', '7c0-7ff'], ['devanagari', '900-97f 1cd0-1cff a8e0-a8ff'], ['bengali', '980-9ff'], ['gurmukhi', 'a00-a7f'],
  ['gujarati', 'a80-aff'], ['oriya', 'b00-b7f'], ['tamil', 'b80-bff'], ['telugu', 'c00-c7f'], ['kannada', 'c80-cff'], ['malayalam', 'd00-d7f'], ['sinhala', 'd80-dff 111e0-111ff'],
  ['thai', 'e00-e7f'], ['lao', 'e80-eff'], ['tibetan', 'f00-fff'], ['myanmar', '1000-109f a9e0-a9ff aa60-aa7f'], ['georgian', '10a0-10ff 1c90-1cbf 2d00-2d2f'],
  ['ethiopic', '1200-139f 2d80-2ddf ab00-ab2f'], ['cherokee', '13a0-13ff ab70-abbf'], ['canadian', '1400-167f 18b0-18ff'], ['khmer', '1780-17ff 19e0-19ff'],
  ['mongolian', '1800-18af'], ['tifinagh', '2d30-2d7f'], ['lisu', 'a4d0-a4ff'], ['javanese', 'a980-a9df'],
  ['arrows', '2190-21ff 27f0-27ff 2900-297f 2b00-2bff 1f800-1f8ff'], ['math', '2100-214f 2200-22ff 27c0-27ef 2980-2aff'], ['technical', '2150-218f 2300-259f'],
  ['shapes', '25a0-26ff 2700-27bf'], ['math-letters', '1d400-1d7ff'], ['pictures', '1f000-1faff'], ['private', 'e000-f8ff'],
];

// What a font for formulas has to have in one file, for its signs are looked up and put together there.
const FORMULAS = `20-3ff 2000-23ff 25a0-25ff 27c0-27ff 2900-2bff 3000-303f 1d400-1d467 1d6a4-1d71b fb00-fb06`;

// Those in the order in which they are looked at: a character is in the first that has it.
const LISTS = {
  text: ALPHABETS.map(([name, ranges, includes]) => ({ name, includes, wanted: parseRanges(ranges) })),
  formulas: [{ name: 'formulas', includes: undefined, wanted: parseRanges(FORMULAS) }, { name: 'math-letters', includes: undefined, wanted: parseRanges('1d400-1d7ff') }],
};

// A font may have nothing of a piece that another includes: then that includes what this one would.
function largest(pieces: readonly Piece[], name: string | undefined): string | undefined {
  if (name === undefined || pieces.some((piece) => piece.name === name)) return name;
  return largest(pieces, ALPHABETS.find(([other]) => other === name)?.[2]);
}

const REST = 256;                          // characters in a file of those that belong to none of the above
const FEW = 40;                            // so few signs of a kind are no file of their own; so few in the end are left out
const SIGNS = new Set(['arrows', 'math', 'technical', 'shapes', 'math-letters', 'pictures', 'private']);

export const isRare = (piece: string): boolean => SIGNS.has(piece) || /^other|-all$/.test(piece);

export function piecesOf(characters: ReadonlySet<number>, kind: keyof typeof LISTS, sliced: ReadonlySet<number> = new Set()): Piece[] {
  const left = new Set([...characters].filter((code) => code >= 0x20 && !sliced.has(code))), pieces: Piece[] = [];
  for (const { name, includes, wanted } of LISTS[kind]) {
    const own = new Set([...wanted].filter((code) => left.has(code)));
    if (own.size < (SIGNS.has(name) ? FEW : 3)) continue;   // 'µ' alone is no Greek
    for (const code of own) left.delete(code);
    pieces.push({ name, characters: own, ...(includes && { includes: largest(pieces, includes) }) });
  }
  const rest = pieces.length && left.size < FEW ? [] : [...left].sort((a, b) => a - b);
  for (let at = 0; at < rest.length; at += REST) pieces.push({ name: `other-${at / REST}`, characters: new Set(rest.slice(at, at + REST)) });
  return pieces;
}
