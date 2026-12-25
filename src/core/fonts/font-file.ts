// A font read from its file: TrueType or OpenType, also out of a collection or a WOFF.
import { transformPath } from '../drawing/geometry/path.ts';
import type { PathData } from '../paint/scene.ts';
import { readCff, type CffTable } from './cff.ts';
import { componentsOf, readGlyphs, writeGlyph, type GlyphData } from './glyf.ts';
import { Positioning } from './gpos.ts';
import { Substitution } from './gsub.ts';
import { LookupTable, readGlyphClasses, type GlyphClasses } from './lookups.ts';
import { FontError, openFonts, type Sfnt } from './sfnt.ts';
import { shape, type Glyph, type Shapeable, type ShapeOptions } from './shape.ts';
import { subsetCff, type DrawnGlyph } from './subset-cff.ts';
import { subsetTrueType, type KeptGlyph } from './subset.ts';
import { allFamilyNames, glyphCountOf, NO_CHARACTERS, readAdvances, readBearings, readCharacterMap, readKerning, readMeasures, readNames,
  type CharacterMap, type Measures, type Names } from './tables.ts';

export type { Glyph } from './shape.ts';
export { FontError } from './sfnt.ts';

// The fonts in a file. A collection has several, any other file one. `borrowed`: it came in a document, for whoever reads
// that; `measures.embeddable` then says whether it may be passed on.
export const readFonts = (data: Uint8Array, borrowed = false): FontFile[] =>
  openFonts(data).map((sfnt) => new FontFile(sfnt, borrowed));

const once = <T>(make: () => T): (() => T) => {
  let made: { readonly value: T } | undefined;
  return () => (made ??= { value: make() }).value;
};

// Reading past the end of the data is what a damaged table leads to, wherever the damage is.
function unlessDamaged<T, E>(read: () => T, otherwise: E): T | E {
  try {
    return read();
  } catch (error) {
    if (error instanceof RangeError || error instanceof FontError) return otherwise;
    throw error;
  }
}

// A glyph that the font has not got, put together of some that it has: a letter with its accent.
export interface MadeGlyph {
  readonly advance: number;
  readonly parts: readonly { readonly glyph: number; readonly x: number; readonly y: number }[]; // moved so far; at least one
}

interface Lookups<A> { readonly table: LookupTable; readonly applier: A }

export class FontFile implements Shapeable {
  readonly names: Names;
  readonly measures: Measures;
  readonly glyphCount: number;
  readonly kind: 'truetype' | 'cff';
  readonly advance: (glyph: number) => number; // in units of which `measures.unitsPerEm` make the font's size
  private readonly sfnt: Sfnt;

  constructor(sfnt: Sfnt, borrowed = false) {
    this.sfnt = sfnt;
    this.kind = sfnt.flavor;
    this.names = readNames(sfnt);
    this.measures = readMeasures(sfnt, borrowed);
    this.glyphCount = glyphCountOf(sfnt);
    this.advance = readAdvances(sfnt);
  }

  // Every family name it goes by, in whichever language.
  get families(): Set<string> { return allFamilyNames(this.sfnt); }

  // ---- characters ----

  private readonly map = once<CharacterMap>(() => unlessDamaged(() => readCharacterMap(this.sfnt), NO_CHARACTERS));
  private readonly glyphs = new Map<number, number>();

  // The glyph of a character, 0 if there is none.
  glyph(code: number): number {
    let glyph = this.glyphs.get(code);
    if (glyph === undefined) {
      const of = (char: number): number => unlessDamaged(() => this.map().glyph(char), 0);
      glyph = of(code) || (code === 0xa0 ? of(0x20) : code === 0x2011 ? of(0x2010) || of(0x2d) : 0);
      if (glyph >= this.glyphCount) glyph = 0;
      this.glyphs.set(code, glyph);
    }
    return glyph;
  }
  variation(code: number, selector: number): number | undefined {
    return unlessDamaged(() => this.map().variation(code, selector), undefined);
  }
  characters(): Iterable<readonly [codePoint: number, glyph: number]> {
    return unlessDamaged(() => [...this.map().characters()], []);
  }

  // ---- shaping ----

  private readonly glyphClasses = once<GlyphClasses>(() => readGlyphClasses(this.sfnt));
  readonly kerning = once(() => readKerning(this.sfnt));
  private readonly gsub = once(() => this.lookups('GSUB', 7, Substitution));
  private readonly gpos = once(() => this.lookups('GPOS', 9, Positioning));
  get classes(): GlyphClasses { return this.glyphClasses(); }
  get substitution(): ReturnType<typeof this.gsub> { return this.gsub(); }
  get positioning(): ReturnType<typeof this.gpos> { return this.gpos(); }

  private lookups<A>(tag: string, extension: number,
    Applier: new (table: LookupTable, classes: GlyphClasses) => A): Lookups<A> | undefined {
    const data = this.sfnt.table(tag);
    if (!data || data.length < 10) return undefined;
    const table = new LookupTable(data, extension);
    return { table, applier: new Applier(table, this.classes) };
  }

  // The glyphs of a text and where they go, from left to right.
  shape(text: string, options?: ShapeOptions): Glyph[] {
    try {
      return shape(this, text, options);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      // The tables for it are damaged: a glyph for each character.
      const glyphs = Array.from(text, (char, i): Glyph => {
        const code = char.codePointAt(0)!, glyph = this.glyph(code);
        return { glyph, code, advance: this.advance(glyph), x: 0, y: 0, cluster: i };
      });
      return options?.rtl ? glyphs.reverse() : glyphs;
    }
  }

  // ---- outlines ----

  private readonly trueType = once<GlyphData>(() => readGlyphs(this.sfnt, this.glyphCount));
  private readonly cff = once<CffTable | undefined>(() => {
    const table = this.sfnt.table('CFF ');
    return table && unlessDamaged(() => readCff(table), undefined);
  });

  // In the units of the font, y upwards. Empty for a space, and for pictures in color.
  outline(glyph: number): PathData {
    return this.kind === 'cff' ? this.cff()?.outline(glyph) ?? [] : this.trueType().outline(glyph);
  }

  // A smaller font file with only these glyphs (and what they are made of), under the same numbers. For a font of kind
  // 'truetype' a TrueType file, for 'cff' a bare CFF table: what PDF embeds. A FontError if the file is too damaged.
  // `made` are glyphs to have besides, by the numbers they shall get, which no other glyph in it may have.
  subset(glyphs: Iterable<number>, made: ReadonlyMap<number, MadeGlyph> = new Map()): Uint8Array<ArrayBuffer> {
    const part = unlessDamaged(() => this.part(new Set([0, ...glyphs]), new Map(Array.from(made, ([number, glyph]) => [number, this.draw(glyph)]))), undefined);
    if (!part) throw new FontError('Damaged font');
    return part;
  }

  private draw({ advance, parts }: MadeGlyph): DrawnGlyph {
    const path = parts.flatMap(({ glyph, x, y }) => transformPath(this.outline(glyph), [1, 0, 0, 1, x, y]));
    return { advance, path, like: parts[0]?.glyph ?? 0 };
  }

  private part(keep: Set<number>, made: ReadonlyMap<number, DrawnGlyph>): Uint8Array<ArrayBuffer> | undefined {
    if (this.kind === 'cff') {
      const cff = this.cff();
      return cff && subsetCff(cff, keep, made);
    }
    const { data } = this.trueType(), bearing = readBearings(this.sfnt), kept = new Map<number, KeptGlyph>();
    for (const glyph of keep) {
      const own = data(glyph), parts = componentsOf(own), isAlone = parts.some((part) => made.has(part)); // something else is under that number
      kept.set(glyph, { data: isAlone ? writeGlyph(this.outline(glyph)) : own, advance: this.advance(glyph), bearing: bearing(glyph) });
      if (!isAlone) for (const part of parts) keep.add(part);
    }
    for (const [number, { advance, path }] of made) kept.set(number, { data: writeGlyph(path), advance });
    return subsetTrueType(this.sfnt, kept);
  }

  // A table of the file as it is.
  table(tag: string): Uint8Array | undefined { return this.sfnt.table(tag); }
}
