// The simple tables of a font: names, measures, the advance of each glyph, which glyph a character has.
import { tagAt, viewOf, type Sfnt } from './sfnt.ts';

export interface Names {
  readonly family: string;                 // with 'Light' or 'Black' in it, where that is a family of its own to Windows
  readonly typographicFamily: string;
  readonly style: string;
  readonly full: string;
  readonly postscript: string;
}

export interface LineMeasure {
  readonly ascent: number;
  readonly descent: number;
  readonly lineGap: number;
}

export interface Measures {
  readonly unitsPerEm: number;
  readonly bounds: readonly [xMin: number, yMin: number, xMax: number, yMax: number];
  readonly ascent: number;                 // for a line, as Windows has it; positive, as the descent
  readonly descent: number;
  readonly lineGap: number;
  readonly across: LineMeasure;            // the same by the 'hhea' table, which others go by
  readonly eastAsian: boolean;             // made for Chinese, Japanese or Korean, says the font
  readonly underlinePosition: number;      // of its middle, below the baseline
  readonly underlineThickness: number;
  readonly strikePosition: number;         // of its middle, above the baseline
  readonly xHeight: number;
  readonly capHeight: number;
  readonly averageWidth: number;
  readonly weight: number;                 // 100 to 900
  readonly stretch: number;                // 1 to 9, 5 is normal
  readonly bold: boolean;
  readonly italic: boolean;
  readonly italicAngle: number;
  readonly monospace: boolean;
  readonly familyClass: number;
  readonly panose: readonly number[];
  readonly embeddable: boolean;            // into a PDF
}

export function readNames(sfnt: Sfnt): Names {
  const table = sfnt.table('name'), names = new Map<number, string>();
  if (table && table.length >= 6) {
    const view = viewOf(table), storage = view.getUint16(4), ranks = new Map<number, number>();
    for (let i = 0, at = 6; i < view.getUint16(2) && at + 12 <= table.length; i++, at += 12) {
      const platform = view.getUint16(at), language = view.getUint16(at + 4), id = view.getUint16(at + 6);
      const rank = platform === 3 && language === 0x409 ? 3 : platform === 0 ? 2 : platform === 3 ? 1.5 : language === 0 ? 1 : 0;
      if (rank <= (ranks.get(id) ?? -1)) continue;
      const start = storage + view.getUint16(at + 10), bytes = table.subarray(start, start + view.getUint16(at + 8));
      let text = '';
      if (platform === 1) for (const byte of bytes) text += String.fromCharCode(byte);
      else for (let j = 0; j + 1 < bytes.length; j += 2) text += String.fromCharCode((bytes[j]! << 8) | bytes[j + 1]!);
      names.set(id, text);
      ranks.set(id, rank);
    }
  }
  const family = names.get(1) ?? names.get(4) ?? names.get(6) ?? '', style = names.get(17) ?? names.get(2) ?? 'Regular';
  return {
    family, typographicFamily: names.get(16) ?? family, style, full: names.get(4) ?? `${family} ${style}`,
    postscript: (names.get(6) ?? family.replace(/\s/g, '')).replace(/[^\x21-\x7e]|[[\](){}<>/%]/g, '') || 'Font',
  };
}

// Every name a font goes by in any language, to find it by the one a document uses.
export function allFamilyNames(sfnt: Sfnt): Set<string> {
  const names = new Set<string>(), table = sfnt.table('name');
  if (!table || table.length < 6) return names;
  const view = viewOf(table), storage = view.getUint16(4);
  for (let i = 0, at = 6; i < view.getUint16(2) && at + 12 <= table.length; i++, at += 12) {
    const id = view.getUint16(at + 6);
    if ((id !== 1 && id !== 4 && id !== 16) || view.getUint16(at) === 1) continue;
    const start = storage + view.getUint16(at + 10), end = Math.min(table.length - 1, start + view.getUint16(at + 8));
    let text = '';
    for (let j = start; j < end; j += 2) text += String.fromCharCode(view.getUint16(j));
    names.add(text);
  }
  return names;
}

const EAST_ASIAN_PAGES = 0x003e0000;                        // code pages 932, 936, 949, 950 and 1361

const EMPTY = new DataView(new ArrayBuffer(128));

// What the maker of a font allows (fsType): nothing, or to put it into documents that are only looked at and printed.
const RESTRICTED = 2, VIEW_ONLY = 4;

export function readMeasures(sfnt: Sfnt, borrowed = false): Measures {
  const view = (tag: string, size: number): DataView | undefined => {
    const table = sfnt.table(tag);
    return table && table.length >= size ? viewOf(table) : undefined;
  };
  const head = view('head', 54) ?? EMPTY, hhea = view('hhea', 36) ?? EMPTY, os2 = view('OS/2', 68), post = view('post', 16);
  const unitsPerEm = head.getUint16(18) || 1000, version = os2 ? (os2.byteLength >= 96 ? os2.getUint16(0) : 1) : 0;
  const selection = os2?.getUint16(62) ?? 0, macStyle = head.getUint16(44), weight = os2?.getUint16(4) || 400;
  const thickness = post?.getInt16(10) || unitsPerEm / 20;
  const measure = lineMeasure(hhea, os2), rights = (os2?.getUint16(8) ?? 0) & 0x000f;
  return {
    unitsPerEm, ...measure, eastAsian: os2 !== undefined && os2.byteLength >= 86 && (os2.getUint32(78) & EAST_ASIAN_PAGES) !== 0,
    bounds: [head.getInt16(36), head.getInt16(38), head.getInt16(40), head.getInt16(42)],
    // the file has the upper edge
    underlinePosition: -(post?.getInt16(8) || -unitsPerEm / 10) + thickness / 2, underlineThickness: thickness,
    strikePosition: os2 ? os2.getInt16(28) - os2.getInt16(26) / 2 : unitsPerEm / 4,
    xHeight: (version >= 2 && os2!.getInt16(86)) || unitsPerEm / 2, capHeight: (version >= 2 && os2!.getInt16(88))
      || unitsPerEm * 0.7,
    averageWidth: os2?.getInt16(2) || unitsPerEm / 2,
    weight: weight < 10 ? weight * 100 : weight, stretch: os2?.getUint16(6) || 5,
    bold: ((selection >> 5) & 1) === 1 || (!os2 && (macStyle & 1) === 1), italic: ((selection & 1) || (selection >> 9) & 1) === 1
      || (!os2 && (macStyle & 2) === 2),
    italicAngle: post ? post.getInt32(4) / 65536 : 0, monospace: (post?.getUint32(12) ?? 0) !== 0,
    familyClass: os2 ? os2.getInt16(30) >> 8 : 0, panose: os2 ? Array.from({ length: 10 }, (_, i) => os2.getUint8(32 + i)) : [],
    embeddable: rights !== RESTRICTED && !(borrowed && rights === VIEW_ONLY),
  };
}

// Three tables claim to say how high a line is. Windows takes the typographic measures if the font asks for it, or else
// its own, with as much of the gap of 'hhea' as goes beyond them.
function lineMeasure(hhea: DataView, os2: DataView | undefined): LineMeasure & { readonly across: LineMeasure } {
  const plain: LineMeasure = { ascent: hhea.getInt16(4), descent: -hhea.getInt16(6), lineGap: Math.max(0, hhea.getInt16(8)) };
  if (!os2 || os2.byteLength < 78) return { ...plain, across: plain };
  const typographic: LineMeasure = { ascent: os2.getInt16(68), descent: -os2.getInt16(70), lineGap: Math.max(0, os2.getInt16(72)) };
  if (((os2.getUint16(62) >> 7) & 1) === 1) return { ...typographic, across: typographic };
  const ascent = os2.getUint16(74), descent = os2.getUint16(76);
  if (!ascent && !descent) return { ...plain, across: plain };
  const windows = { ascent, descent, lineGap: Math.max(0, plain.lineGap - (ascent + descent - plain.ascent - plain.descent)) };
  return { ...windows, across: plain.ascent || plain.descent ? plain : windows };
}

// The advance of each glyph. Those beyond the end of the table are as wide as its last.
export function readAdvances(sfnt: Sfnt): (glyph: number) => number {
  const table = sfnt.table('hmtx'), hhea = sfnt.table('hhea');
  const count = Math.min(hhea && hhea.length >= 36 ? viewOf(hhea).getUint16(34) : 0, table ? table.length >> 2 : 0);
  if (!table || !count) return () => 0;
  const view = viewOf(table);
  return (glyph) => view.getUint16(4 * Math.min(glyph, count - 1));
}

// How far right of the pen a glyph starts, which for TrueType is not always where its outline has it.
export function readBearings(sfnt: Sfnt): (glyph: number) => number | undefined {
  const table = sfnt.table('hmtx'), hhea = sfnt.table('hhea');
  if (!table || !hhea || hhea.length < 36) return () => undefined;
  const view = viewOf(table), count = viewOf(hhea).getUint16(34);
  return (glyph) => {
    const at = glyph < count ? 4 * glyph + 2 : 4 * count + 2 * (glyph - count);
    return at + 2 <= table.length ? view.getInt16(at) : undefined;
  };
}

export function glyphCountOf(sfnt: Sfnt): number {
  const maxp = sfnt.table('maxp');
  return maxp && maxp.length >= 6 ? viewOf(maxp).getUint16(4) : 0;
}

// ---- characters to glyphs ----

export interface CharacterMap {
  glyph(codePoint: number): number;        // 0: there is none
  variation(codePoint: number, selector: number): number | undefined; // the glyph for a character followed by a variation selector
  characters(): Generator<readonly [codePoint: number, glyph: number]>;
}

type Entries = () => Generator<readonly [number, number]>;

export const NO_CHARACTERS: CharacterMap = { glyph: () => 0, variation: () => undefined, *characters() { /* none */ } };

export function readCharacterMap(sfnt: Sfnt): CharacterMap {
  const table = sfnt.table('cmap');
  if (!table || table.length < 4) return NO_CHARACTERS;
  const view = viewOf(table);
  let best = 0, bestAt = 0, symbolic = false, variations = 0;
  for (let i = 0; i < view.getUint16(2); i++) {
    const at = 4 + 8 * i, platform = view.getUint16(at), encoding = view.getUint16(at + 2), start = view.getUint32(at + 4);
    if (start + 4 > table.length) continue;
    if (platform === 0 && encoding === 5) { variations = start; continue; }
    const rank = platform === 3 ? ({ 10: 6, 1: 5, 0: 3 }[encoding] ?? 0) : platform === 0
      ? (encoding >= 4 && encoding !== 5 ? 5.5 : 4) : platform === 1 && encoding === 0 ? 1 : 0;
    if (rank > best) { best = rank; bestAt = start; symbolic = platform === 3 && encoding === 0; }
  }
  if (!best) return NO_CHARACTERS;
  const [direct, characters] = readSubtable(view, bestAt);
  // Fonts of symbols have their glyphs in the private use area, and are asked for them there or by the plain code.
  const glyph = symbolic ? (code: number) => direct(code) || (code <= 0xff ? direct(0xf000 + code) : 0) : direct;
  return { glyph, characters, variation: variations ? readVariations(view, variations, glyph) : () => undefined };
}

function readSubtable(view: DataView, at: number): readonly [(code: number) => number, Entries] {
  const format = view.getUint16(at);
  if (format === 4) return readSegments(view, at);
  if (format === 12 || format === 13) {
    const count = view.getUint32(at + 12), start = (i: number) => view.getUint32(at + 16 + 12 * i),
      end = (i: number) => view.getUint32(at + 20 + 12 * i);
    const glyphAt = (i: number, code: number) => view.getUint32(at + 24 + 12 * i) + (format === 12 ? code - start(i) : 0);
    return [(code) => {
      let low = 0, high = count - 1;
      while (low <= high) {
        const middle = (low + high) >> 1;
        if (code < start(middle)) high = middle - 1;
        else if (code > end(middle)) low = middle + 1;
        else return glyphAt(middle, code);
      }
      return 0;
    }, function* () {
      for (let i = 0; i < count; i++) for (let code = start(i); code <= end(i); code++) yield [code, glyphAt(i, code)];
    }];
  }
  if (format === 0 || format === 6) {
    const first = format === 6 ? view.getUint16(at + 6) : 0, count = format === 6 ? view.getUint16(at + 8) : 256;
    const glyph = (code: number) =>
      (code < first || code >= first + count ? 0 : format === 6 ? view.getUint16(at + 10 + 2 * (code - first))
      : view.getUint8(at + 6 + code));
    return [glyph, function* () {
      for (let code = first; code < first + count; code++) if (glyph(code)) yield [code, glyph(code)];
    }];
  }
  return [() => 0, function* () { /* a format of old East Asian fonts */ }];
}

function readSegments(view: DataView, at: number): readonly [(code: number) => number, Entries] {
  const count = view.getUint16(at + 6) >> 1, ends = at + 14, starts = ends + 2 * count + 2, deltas = starts + 2 * count,
    offsets = deltas + 2 * count;
  const inSegment = (i: number, code: number): number => {
    const delta = view.getUint16(deltas + 2 * i), offset = view.getUint16(offsets + 2 * i);
    if (!offset) return (code + delta) & 0xffff;
    const place = offsets + 2 * i + offset + 2 * (code - view.getUint16(starts + 2 * i));
    const glyph = place + 2 <= view.byteLength ? view.getUint16(place) : 0;
    return glyph ? (glyph + delta) & 0xffff : 0;
  };
  return [(code) => {
    if (code > 0xffff) return 0;
    let low = 0, high = count - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (view.getUint16(ends + 2 * middle) < code) low = middle + 1;
      else high = middle;
    }
    return low < count && view.getUint16(starts + 2 * low) <= code
      && code <= view.getUint16(ends + 2 * low) ? inSegment(low, code) : 0;
  }, function* () {
    for (let i = 0; i < count; i++) {
      for (let code = view.getUint16(starts + 2 * i), end = view.getUint16(ends + 2 * i); code <= end && code < 0xffff; code++) {
        const glyph = inSegment(i, code);
        if (glyph) yield [code, glyph];
      }
    }
  }];
}

function readVariations(view: DataView, at: number, glyph: (code: number) => number): CharacterMap['variation'] {
  const uint24 = (offset: number) => (view.getUint16(offset) << 8) | view.getUint8(offset + 2);
  return (code, selector) => {
    for (let i = 0, record = at + 10; i < view.getUint32(at + 6); i++, record += 11) {
      if (uint24(record) !== selector) continue;
      const usual = view.getUint32(record + 3), special = view.getUint32(record + 7);
      if (usual) for (let j = 0; j < view.getUint32(at + usual); j++) {
        const range = at + usual + 4 + 4 * j, first = uint24(range);
        if (code >= first && code <= first + view.getUint8(range + 3)) return glyph(code);
      }
      if (special) for (let j = 0; j < view.getUint32(at + special); j++) {
        const entry = at + special + 4 + 5 * j;
        if (uint24(entry) === code) return view.getUint16(entry + 3);
      }
    }
    return undefined;
  };
}

// The lookups of the old 'kern' table, for fonts that have no kerning in GPOS.
export function readKerning(sfnt: Sfnt): ((left: number, right: number) => number) | undefined {
  const table = sfnt.table('kern');
  if (!table || table.length < 18) return undefined;
  const view = viewOf(table);
  if (view.getUint16(0) !== 0) return undefined;             // Apple's form
  const pairs = new Map<number, number>();
  for (let i = 0, at = 4; i < view.getUint16(2) && at + 14 <= table.length; i++) {
    const length = view.getUint16(at + 2), coverage = view.getUint16(at + 4);
    if (coverage >> 8 === 0 && (coverage & 7) === 1) {        // format 0, horizontal, not a minimum, not across
      const count = view.getUint16(at + 6);
      for (let j = 0, pair = at + 14; j < count && pair + 6 <= table.length; j++, pair += 6) {
        const key = view.getUint32(pair);
        pairs.set(key, (coverage & 8 ? 0 : pairs.get(key) ?? 0) + view.getInt16(pair + 4));
      }
    }
    at += length || table.length;
  }
  return pairs.size ? (left, right) => pairs.get(((left << 16) | right) >>> 0) ?? 0 : undefined;
}
