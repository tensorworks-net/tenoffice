// A font file for a page of the web or an SVG with only what some texts need: their characters, the glyphs that these become, and
// the rules by which they do. Glyphs keep their numbers, for the rules name them by those.
import type { PathCommand, PathData } from '../paint/scene.ts';
import { concat } from '../package/bytes.ts';
import { zlib } from '../package/deflate.ts';
import type { FontFace } from './fonts.ts';
import { openFonts, viewOf, writeSfnt } from './sfnt.ts';
import { type KeptGlyph, subsetTrueType, writeGlyph } from './subset.ts';

export interface NeededOfFont {
  readonly characters: ReadonlyMap<number, number>; // the glyph that the font has for each
  readonly glyphs: ReadonlySet<number>;    // what they became in the text
  readonly substitutes: boolean;           // some became others than those that the font has for them
  readonly moves: boolean;                 // or are not where they would be by their width alone
}

// Always TrueType: a CFF font would have to be written with all its glyphs for them to keep their numbers.
export function webSubset(face: FontFace, { characters, glyphs, substitutes, moves }: NeededOfFont): Uint8Array<ArrayBuffer> {
  // With the last glyph there are as many as before, and no rule leads to one that is not there.
  const keep = new Set([0, ...characters.values(), ...glyphs, face.glyphCount - 1]);
  const [font] = openFonts(face.kind === 'truetype' ? face.subset(keep) : withCurves(face, keep)), tables = new Map<string, Uint8Array>();
  const take = (tag: string, table = face.table(tag)): void => { if (table) tables.set(tag, table); };
  for (const tag of ['OS/2', 'cvt ', 'fpgm', 'gasp', 'glyf', 'head', 'hhea', 'hmtx', 'loca', 'maxp', 'prep']) take(tag, font!.table(tag));
  if (substitutes) take('GSUB');
  if (moves) take(face.table('GPOS') ? 'GPOS' : 'kern');
  if (substitutes || moves) take('GDEF');
  tables.set('cmap', characterTable(characters));
  tables.set('name', nameTable(face.names.full || face.names.family));
  tables.set('post', Uint8Array.of(0, 3, ...new Uint8Array(30))); // no names of glyphs
  return packed(writeSfnt(tables));
}

// ---- tables ----

// Format 12, by groups of characters whose glyphs follow each other as they do.
function characterTable(characters: ReadonlyMap<number, number>): Uint8Array {
  const groups: [first: number, last: number, glyph: number][] = [];
  for (const [code, glyph] of [...characters].sort(([a], [b]) => a - b)) {
    const group = groups.at(-1);
    if (group && code === group[1] + 1 && glyph === group[2] + code - group[0]) group[1] = code;
    else groups.push([code, code, glyph]);
  }
  const table = new Uint8Array(28 + 12 * groups.length), view = viewOf(table);
  [0, 1, 3, 10].forEach((value, i) => view.setUint16(2 * i, value)); // version, one subtable, for Windows, all of Unicode
  view.setUint32(8, 12);
  view.setUint16(12, 12);
  view.setUint32(16, table.length - 12);
  view.setUint32(24, groups.length);
  groups.flat().forEach((value, i) => view.setUint32(28 + 4 * i, value));
  return table;
}

// The least that readers want: family, style, a name that is the only one, the full and the PostScript name.
function nameTable(name: string): Uint8Array {
  const plain = name.replace(/[^ -~]/g, ''), texts: [id: number, text: string][] = [[1, name], [2, 'Regular'], [3, name], [4, name], [6, plain.replace(/[^\w-]/g, '') || 'Font']];
  const records = new Uint8Array(6 + 12 * texts.length), view = viewOf(records), letters: number[] = [];
  view.setUint16(2, texts.length);
  view.setUint16(4, records.length);
  texts.forEach(([id, text], i) => {
    [3, 1, 0x409, id, 2 * text.length, letters.length].forEach((value, k) => view.setUint16(6 + 12 * i + 2 * k, value));
    for (let k = 0; k < text.length; k++) letters.push(text.charCodeAt(k) >> 8, text.charCodeAt(k) & 255);
  });
  return concat([records, Uint8Array.from(letters)]);
}

// ---- glyphs of a CFF font ----

function withCurves(face: FontFace, keep: ReadonlySet<number>): Uint8Array {
  const kept = new Map<number, KeptGlyph>();
  for (const glyph of keep) kept.set(glyph, { data: writeGlyph(quadratic(face.outline(glyph))), advance: face.advance(glyph) });
  const maxp = new Uint8Array(32), view = viewOf(maxp);
  view.setUint32(0, 0x00010000);
  view.setUint16(14, 1);                   // no zone for points of its own
  const table = (tag: string): Uint8Array | undefined => (tag === 'maxp' ? maxp : tag === 'cvt ' || tag === 'fpgm' || tag === 'prep' ? undefined : face.table(tag));
  return subsetTrueType({ flavor: 'truetype', table, has: (tag) => table(tag) !== undefined }, kept);
}

const EXACT = 0.5;                         // units of the font: glyphs have their points on whole ones

// Curves with two control points as several with one each, as many as it takes for nobody to see it.
export function quadratic(path: PathData): PathData {
  const made: PathCommand[] = [];
  let x = 0, y = 0;
  for (const command of path) {
    if (command[0] === 'C') {
      const [, x1, y1, x2, y2, x3, y3] = command, off = Math.hypot(x3 - 3 * x2 + 3 * x1 - x, y3 - 3 * y2 + 3 * y1 - y);
      const count = Math.max(1, Math.ceil(Math.cbrt((Math.sqrt(3) / 36) * off / EXACT)));
      const at = (t: number, a: number, b: number, c: number, d: number): number => (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t ** 2 * c + t ** 3 * d;
      const slope = (t: number, a: number, b: number, c: number, d: number): number => 3 * ((1 - t) ** 2 * (b - a) + 2 * (1 - t) * t * (c - b) + t ** 2 * (d - c));
      for (let i = 0; i < count; i++) {
        // Of each part the point that both of its control points mean: three quarters of their sum, less a quarter of its ends'.
        const from = i / count, to = (i + 1) / count, step = (to - from) / 3;
        const middle = (a: number, b: number, c: number, d: number): number => {
          const start = at(from, a, b, c, d), end = at(to, a, b, c, d), one = start + slope(from, a, b, c, d) * step, two = end - slope(to, a, b, c, d) * step;
          return (3 * (one + two) - start - end) / 4;
        };
        made.push(['Q', middle(x, x1, x2, x3), middle(y, y1, y2, y3), at(to, x, x1, x2, x3), at(to, y, y1, y2, y3)]);
      }
      [x, y] = [x3, y3];
    } else {
      made.push(command);
      if (command[0] !== 'Z') [x, y] = [command.at(-2) as number, command.at(-1) as number];
    }
  }
  return made;
}

// ---- WOFF ----

// Each table by itself, as small as it gets (W3C, WOFF File Format 1.0).
function packed(font: Uint8Array): Uint8Array<ArrayBuffer> {
  const view = viewOf(font), count = view.getUint16(4), directory = new Uint8Array(44 + 20 * count), out = viewOf(directory), parts: Uint8Array[] = [directory];
  let at = directory.length;
  for (let i = 0; i < count; i++) {
    const from = 12 + 16 * i, start = view.getUint32(from + 8), length = view.getUint32(from + 12), table = font.subarray(start, start + length), small = zlib(table);
    const data = small.length < length ? small : table, entry = 44 + 20 * i;
    [view.getUint32(from), at, data.length, length, view.getUint32(from + 4)].forEach((value, k) => out.setUint32(entry + 4 * k, value));
    parts.push(data, new Uint8Array(-data.length & 3));
    at += (data.length + 3) & ~3;
  }
  out.setUint32(0, 0x774f4646);
  out.setUint32(4, view.getUint32(0));
  out.setUint32(8, at);
  out.setUint16(12, count);
  out.setUint32(16, font.length);
  out.setUint16(20, 1);
  return concat(parts);
}
