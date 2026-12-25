// A font read from its file: TrueType or OpenType, also out of a collection or a WOFF.
import type { PathData } from '../paint/scene.ts';
import { readCff, type CffTable } from './cff.ts';
import { componentsOf, readGlyphs, type GlyphData } from './glyf.ts';
import { Positioning } from './gpos.ts';
import { Substitution } from './gsub.ts';
import { LookupTable, readGlyphClasses, type GlyphClasses } from './lookups.ts';
import { openFonts, type Sfnt } from './sfnt.ts';
import { shape, type Glyph, type Shapeable, type ShapeOptions } from './shape.ts';
import { subsetCff } from './subset-cff.ts';
import { subsetTrueType } from './subset.ts';
import { allFamilyNames, glyphCountOf, readAdvances, readCharacterMap, readKerning, readMeasures, readNames, type CharacterMap,
  type Measures, type Names } from './tables.ts';

export type { Glyph } from './shape.ts';
export { FontError } from './sfnt.ts';

// The fonts in a file. A collection has several, any other file one.
export const readFonts = (data: Uint8Array): FontFile[] => openFonts(data).map((sfnt) => new FontFile(sfnt));

const once = <T>(make: () => T): (() => T) => {
  let made: { readonly value: T } | undefined;
  return () => (made ??= { value: make() }).value;
};

interface Lookups<A> { readonly table: LookupTable; readonly applier: A }

export class FontFile implements Shapeable {
  readonly names: Names;
  readonly measures: Measures;
  readonly glyphCount: number;
  readonly kind: 'truetype' | 'cff';
  readonly advance: (glyph: number) => number; // in units of which `measures.unitsPerEm` make the font's size
  private readonly sfnt: Sfnt;

  constructor(sfnt: Sfnt) {
    this.sfnt = sfnt;
    this.kind = sfnt.flavor;
    this.names = readNames(sfnt);
    this.measures = readMeasures(sfnt);
    this.glyphCount = glyphCountOf(sfnt);
    this.advance = readAdvances(sfnt);
  }

  // Every family name it goes by, in whichever language.
  get families(): Set<string> { return allFamilyNames(this.sfnt); }

  // ---- characters ----

  private readonly map = once<CharacterMap>(() => readCharacterMap(this.sfnt));
  private readonly glyphs = new Map<number, number>();

  // The glyph of a character, 0 if there is none.
  glyph(code: number): number {
    let glyph = this.glyphs.get(code);
    if (glyph === undefined) {
      glyph = this.map().glyph(code)
        || (code === 0xa0 ? this.map().glyph(0x20) : code === 0x2011 ? this.map().glyph(0x2010) || this.map().glyph(0x2d) : 0);
      if (glyph >= this.glyphCount) glyph = 0;
      this.glyphs.set(code, glyph);
    }
    return glyph;
  }
  variation(code: number, selector: number): number | undefined { return this.map().variation(code, selector); }
  characters(): Iterable<readonly [codePoint: number, glyph: number]> { return this.map().characters(); }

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
  private readonly cff = once<CffTable | undefined>(() => { const table = this.sfnt.table('CFF '); return table && readCff(table);
    });

  // In the units of the font, y upwards. Empty for a space, and for pictures in color.
  outline(glyph: number): PathData {
    return this.kind === 'cff' ? this.cff()?.outline(glyph) ?? [] : this.trueType().outline(glyph);
  }

  // A smaller font file with only these glyphs (and what they are made of), under the same numbers. For a font of kind
  // 'truetype' a TrueType file, for 'cff' a bare CFF table: what PDF embeds.
  subset(glyphs: Iterable<number>): Uint8Array<ArrayBuffer> {
    const keep = new Set([0, ...glyphs]);
    const cff = this.kind === 'cff' ? this.cff() : undefined;
    if (cff) return subsetCff(cff, keep);
    const { data } = this.trueType();
    for (const glyph of keep) for (const part of componentsOf(data(glyph))) keep.add(part);
    return subsetTrueType(this.sfnt, this.glyphCount, keep, data);
  }

  // A table of the file as it is.
  table(tag: string): Uint8Array | undefined { return this.sfnt.table(tag); }
}
