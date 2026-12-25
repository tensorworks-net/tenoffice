// A CFF table with only some of the glyphs. As in subset.ts the glyphs keep their numbers; those that are not wanted
// become empty programs. The result is always a CID font, whose glyphs PDF finds by their numbers.
import { concat } from '../package/bytes.ts';
import { readDict, readIndex, readSelect, TOP, type CffTable, type Dict } from './cff.ts';

const EMPTY_GLYPH = Uint8Array.of(14);                       // endchar
const PRIVATE_KEPT = [6, 7, 8, 9, 10, 11, 20, 21, 1209, 1210, 1211, 1212, 1213, 1214, 1217, 1218, 1219]; // hints and widths
const STANDARD_STRINGS = 391;

export function subsetCff(cff: CffTable, keep: ReadonlySet<number>): Uint8Array<ArrayBuffer> {
  const { data, top } = cff, count = Math.min(cff.charStrings.length, Math.max(...keep) + 1);
  const select = top.get(TOP.fdSelect)?.[0], array = top.get(TOP.fdArray)?.[0];
  const fontOf = cff.isCid && select ? readSelect(data, select) : () => 0;
  const fonts = cff.isCid && array ? readIndex(data, array).items.map((item) => readDict(item)) : [top];

  // Only the private data of fonts that some kept glyph is of.
  const used = [...new Set([...keep].filter((glyph) => glyph < count).map(fontOf))].sort((a, b) => a - b);
  const glyphs = Array.from({ length: count }, (_, glyph) => (keep.has(glyph) ? cff.charStrings[glyph]! : EMPTY_GLYPH));
  const selection = new Uint8Array(count + 1);                 // format 0: a byte for each glyph
  for (const glyph of keep) if (glyph < count) selection[1 + glyph] = Math.max(0, used.indexOf(fontOf(glyph)));
  const charset = concat([Uint8Array.of(2), uint16(1), uint16(Math.max(0, count - 2))]); // glyph n is CID n

  const matrix = top.get(TOP.fontMatrix);
  const topDict = (places: readonly number[]): Uint8Array => concat([
    entry(TOP.registry, [STANDARD_STRINGS, STANDARD_STRINGS + 1, 0], true),
    ...(top.get(5) ? [entry(5, top.get(5)!)] : []), ...(matrix ? [entry(TOP.fontMatrix, matrix)] : []), entry(1234, [count]),
    entry(TOP.charset, [places[0]!], true), entry(TOP.fdSelect, [places[1]!], true), entry(TOP.charStrings, [places[2]!], true),
    entry(TOP.fdArray, [places[3]!], true),
  ]);
  const strings = index([ascii('Adobe'), ascii('Identity')]), header = Uint8Array.of(1, 0, 4, 4),
    name = index([cff.names.items[0] ?? ascii('Font')]);
  const programs = index(glyphs), globals = index(cff.globals.items);
  const before = concat([header, name, index([topDict([0, 0, 0, 0])]), strings, globals]).length;

  const charsetAt = before, selectAt = charsetAt + charset.length, programsAt = selectAt + selection.length;
  const privates: Uint8Array[] = [], dicts: Uint8Array[] = [];
  let at = programsAt + programs.length;
  for (const font of used) {
    const { dict, block } = privateOf(data, fonts[font] ?? top);
    const own = cff.isCid ? fonts[font]?.get(TOP.fontMatrix) : undefined;
    dicts.push(concat([...(own ? [entry(TOP.fontMatrix, own)] : []), entry(TOP.private, [dict, at], true)]));
    privates.push(block);
    at += block.length;
  }
  return concat([header, name, index([topDict([charsetAt, selectAt, programsAt, at])]), strings, globals, charset, selection,
    programs, ...privates, index(dicts)]);
}

// The private dictionary of a font with its subroutines behind it.
function privateOf(data: Uint8Array, font: Dict): { readonly dict: number; readonly block: Uint8Array } {
  const [size = 0, start = 0] = font.get(TOP.private) ?? [], old = readDict(data.subarray(start, start + size)),
    subroutines = old.get(19)?.[0];
  const kept = concat(PRIVATE_KEPT.flatMap((key) => { const value = old.get(key); return value ? [entry(key, value)] : []; }));
  if (!subroutines) return { dict: kept.length, block: kept };
  const length = kept.length + entry(19, [0], true).length;
  return { dict: length, block: concat([kept, entry(19, [length], true), index(readIndex(data, start + subroutines).items)]) };
}

// ---- writing ----

const ascii = (text: string): Uint8Array => Uint8Array.from(text, (char) => char.charCodeAt(0));
const uint16 = (value: number): Uint8Array => Uint8Array.of(value >> 8, value & 255);

function index(items: readonly Uint8Array[]): Uint8Array {
  if (!items.length) return uint16(0);
  const offsets = new Uint8Array(4 * (items.length + 1)), view = new DataView(offsets.buffer);
  let at = 1;
  for (const [i, { length }] of items.entries()) { view.setUint32(4 * i, at); at += length; }
  view.setUint32(4 * items.length, at);
  return concat([uint16(items.length), Uint8Array.of(4), offsets, ...items]);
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
