// A CFF table with only some of the glyphs. The result is always a CID font: its glyphs stand one after the other, and its
// charset says which numbers they had, by which PDF finds them. Fonts for Chinese, Japanese and Korean have tens of
// thousands of subroutines, so only those are kept that the glyphs call.
import { concat } from '../package/bytes.ts';
import type { PathCommand, PathData } from '../paint/scene.ts';
import { FontError } from './sfnt.ts';
import { FEW, MANY, readDict, readIndex, TOP, type Calls, type CffTable, type Dict } from './cff.ts';

const PRIVATE_KEPT = [6, 7, 8, 9, 10, 11, 20, 21, 1209, 1210, 1211, 1212, 1213, 1214, 1217, 1218, 1219]; // hints and widths
const SUBROUTINES = 19, USUAL_WIDTH = 21, BOUNDS = 5, CID_COUNT = 1234, STANDARD_STRINGS = 391;

// A glyph that the font has not got.
export interface DrawnGlyph {
  readonly advance: number;
  readonly path: PathData;                 // in the units of the font, y upwards
  readonly like: number;                   // a glyph of the same font within this one
}

// `keep` has glyph 0, which every font begins with. `made` are glyphs to have besides, by the numbers they shall get.
export function subsetCff(cff: CffTable, keep: ReadonlySet<number>, made: ReadonlyMap<number, DrawnGlyph> = new Map()): Uint8Array<ArrayBuffer> {
  const { data, top } = cff, array = top.get(TOP.fdArray)?.[0];
  const glyphs = [...[...keep].filter((glyph) => cff.charStrings[glyph] && !made.has(glyph)), ...made.keys()].sort((a, b) => a - b);
  if (!glyphs.length) throw new FontError('A font without glyphs');
  const fonts = cff.isCid && array ? readIndex(data, array).items.map((item) => readDict(item)) : [top];

  // The fonts within this one that some glyph is of, with what their glyphs call.
  const called = new Map<number, Set<number>>(), global = new Set<number>();
  const fontOf = (glyph: number): number => cff.fontOf(made.get(glyph)?.like ?? glyph);
  for (const glyph of glyphs) {
    const font = fontOf(glyph), local = called.get(font) ?? new Set<number>(), calls: Calls = { local, global };
    called.set(font, local);
    if (!made.has(glyph)) cff.outline(glyph, calls);
  }
  const used = [...called.keys()].sort((a, b) => a - b);
  const selection = Uint8Array.from([0, ...glyphs.map((glyph) => used.indexOf(fontOf(glyph)))]);
  const charset = concat([Uint8Array.of(0), ...glyphs.slice(1).map(uint16)]);

  const matrix = top.get(TOP.fontMatrix), bounds = top.get(BOUNDS);
  const topDict = (places: readonly number[]): Uint8Array => concat([
    entry(TOP.registry, [STANDARD_STRINGS, STANDARD_STRINGS + 1, 0], true),
    ...(bounds ? [entry(BOUNDS, bounds)] : []), ...(matrix ? [entry(TOP.fontMatrix, matrix)] : []), entry(
      CID_COUNT, [glyphs.at(-1)! + 1],
    ),
    entry(TOP.charset, [places[0]!], true), entry(TOP.fdSelect, [places[1]!], true), entry(TOP.charStrings, [places[2]!], true),
    entry(TOP.fdArray, [places[3]!], true),
  ]);
  const strings = index([ascii('Adobe'), ascii('Identity')]), header = Uint8Array.of(1, 0, 4, 4),
    name = index([cff.names.items[0] ?? ascii('Font')]);
  const programOf = (glyph: number): Uint8Array => {
    const own = made.get(glyph), [size = 0, start = 0] = fonts[fontOf(glyph)]?.get(TOP.private) ?? [];
    return own ? programFor(own, readDict(data.subarray(start, start + size)).get(USUAL_WIDTH)?.[0] ?? 0) : cff.charStrings[glyph]!;
  };
  const programs = index(glyphs.map(programOf)), globals = index(only(cff.globals.items, global));
  const before = concat([header, name, index([topDict([0, 0, 0, 0])]), strings, globals]).length;

  const charsetAt = before, selectAt = charsetAt + charset.length, programsAt = selectAt + selection.length;
  const privates: Uint8Array[] = [], dicts: Uint8Array[] = [];
  let at = programsAt + programs.length;
  for (const font of used) {
    const { dict, block } = privateOf(data, fonts[font] ?? top, called.get(font)!);
    const own = cff.isCid ? fonts[font]?.get(TOP.fontMatrix) : undefined;
    dicts.push(concat([...(own ? [entry(TOP.fontMatrix, own)] : []), entry(TOP.private, [dict, at], true)]));
    privates.push(block);
    at += block.length;
  }
  return concat([header, name, index([topDict([charsetAt, selectAt, programsAt, at])]), strings, globals, charset, selection,
    programs, ...privates, index(dicts)]);
}

// The program that draws a glyph. It begins with its width, as the difference from a usual one.
function programFor({ advance, path }: DrawnGlyph, usualWidth: number): Uint8Array {
  const program: number[] = [...operand(advance - usualWidth)];
  let x = 0, y = 0;
  for (const [type, ...places] of path) {
    if (type === 'Z') continue;
    for (const [i, place] of (places as readonly number[]).entries()) {
      program.push(...operand(place - (i % 2 ? y : x)));
      if (i % 2) y = place;
      else x = place;
    }
    program.push(OPERATORS[type]);
  }
  return Uint8Array.from([...program, END]);
}
const OPERATORS: Readonly<Record<Exclude<PathCommand[0], 'Z'>, number>> = { M: 21, L: 5, C: 8, Q: 8 }, END = 14; // these outlines have no Q

const operand = (value: number): number[] =>
  (Number.isInteger(value) && Math.abs(value) < 0x8000 ? [28, (value >> 8) & 255, value & 255] : [255, ...uint32(Math.round(value * 65536))]);

// The private dictionary of a font with its subroutines behind it.
function privateOf(
  data: Uint8Array, font: Dict, called: ReadonlySet<number>,
): { readonly dict: number; readonly block: Uint8Array } {
  const [size = 0, start = 0] = font.get(TOP.private) ?? [], old = readDict(data.subarray(start, start + size)),
    subroutines = old.get(SUBROUTINES)?.[0];
  const kept = concat(PRIVATE_KEPT.flatMap((key) => { const value = old.get(key); return value ? [entry(key, value)] : []; }));
  if (!subroutines || !called.size) return { dict: kept.length, block: kept };
  const length = kept.length + entry(SUBROUTINES, [0], true).length;
  return {
    dict: length,
    block: concat([kept, entry(SUBROUTINES, [length], true), index(only(readIndex(data, start + subroutines).items, called))]),
  };
}

// The subroutines that are called, under the numbers they have, and nothing in place of the others. Those at the end are
// left out, but for as many as it takes to be called by the same numbers.
function only(items: readonly Uint8Array[], called: ReadonlySet<number>): Uint8Array[] {
  if (!called.size) return [];
  const least = items.length < FEW ? 0 : items.length < MANY ? FEW : MANY;
  return items.slice(0, Math.max(least, Math.max(...called) + 1)).map((item, i) => (called.has(i) ? item : NOTHING));
}
const NOTHING = new Uint8Array();

// ---- writing ----

const ascii = (text: string): Uint8Array => Uint8Array.from(text, (char) => char.charCodeAt(0));
const uint16 = (value: number): Uint8Array => Uint8Array.of(value >> 8, value & 255);
const uint32 = (value: number): number[] => [(value >> 24) & 255, (value >> 16) & 255, (value >> 8) & 255, value & 255];

function index(items: readonly Uint8Array[]): Uint8Array {
  if (!items.length) return uint16(0);
  const end = 1 + items.reduce((sum, { length }) => sum + length, 0);
  const size = end < 0x100 ? 1 : end < 0x10000 ? 2 : end < 0x1000000 ? 3 : 4;
  const offsets = new Uint8Array(size * (items.length + 1));
  let at = 1;
  for (let i = 0; i <= items.length; i++) {
    for (let k = 0; k < size; k++) offsets[size * i + k] = at >>> (8 * (size - 1 - k));
    at += items[i]?.length ?? 0;
  }
  return concat([uint16(items.length), Uint8Array.of(size), offsets, ...items]);
}

// An operator with its operands. `fixed` writes them in five bytes each, so that the length does not depend on them.
function entry(operator: number, operands: readonly number[], fixed = false): Uint8Array {
  const bytes: number[] = [];
  for (const value of operands) {
    if (fixed) bytes.push(29, (value >> 24) & 255, (value >> 16) & 255, (value >> 8) & 255, value & 255);
    else if (Number.isInteger(value) && Math.abs(value) <= 107) bytes.push(value + 139);
    else if (Number.isInteger(value)) bytes.push(29, (value >> 24) & 255, (value >> 16) & 255, (value >> 8) & 255, value & 255);
    else {
      const nibbles = [...String(value).replace('e-', 'n')].map((char) =>
        (char === '.' ? 10 : char === 'e' ? 11 : char === 'n' ? 12 : char === '-' ? 14 : Number(char)));
      nibbles.push(15);
      if (nibbles.length % 2) nibbles.push(15);
      bytes.push(30);
      for (let i = 0; i < nibbles.length; i += 2) bytes.push((nibbles[i]! << 4) | nibbles[i + 1]!);
    }
  }
  if (operator >= 1200) bytes.push(12, operator - 1200);
  else bytes.push(operator);
  return Uint8Array.from(bytes);
}
