// What layout needs to know about fonts. There are two sources: a canvas, which measures with the fonts the browser
// has (canvas-fonts.ts), and font files (file-fonts.ts), which also give glyphs and outlines for PDF and for text turned
// into shapes. Tests of layout use fixed-fonts.ts, where every letter is half as wide as the font is large.
//
// Layouts are remembered by the `Fonts` they were made with: when more fonts have loaded, make a new one.
import type { Font } from '../paint/scene.ts';
import type { DocumentFonts } from './document-fonts.ts';
import type { FontFile, Glyph } from './font-file.ts';

export interface Fonts {
  // How far the text advances, in points, without letter spacing. Characters the font does not have are measured in the
  // one that will stand in for them.
  width(text: string, font: Font, options?: TextOptions): number;
  // Of the font a document names, though another may be drawn in its place. Given a text, with room for the fonts that
  // stand in for characters this one lacks, as far as that can be known.
  metrics(font: Font, text?: string): FontMetrics;
  // How wide the letters of a font are on average, in points, as the font itself says: of the one that a document names, though another may be
  // drawn in its place. Unknown for one that is not here and not one of Office's.
  averageWidth?(font: Font): number | undefined;
  // The family that is really used for a family a document names: 'Carlito' for 'Calibri' where Calibri is missing.
  resolve(family: string): string;
  // Whether the measures are those of the font itself, though another may be drawn in its place.
  knows?(font: Font): boolean;
  // The families that show a text, for CSS: the one that is really used, and after it those that stand in for characters
  // which it lacks. Without this the browser picks those itself.
  families?(text: string, font: Font): readonly string[];
  // The text as a browser has to be given it to draw what was measured here. Of a letter that the font has only in parts,
  // such as ặ, the parts: Firefox and WebKit would take the whole one from some other font. And a sign that keeps letters
  // apart (U+200C) where the font would join them though `features` say that it should not: WebKit has no other way.
  written?(text: string, font: Font, options?: TextOptions): string;
  // Which glyphs show a text, for PDF: only fonts that come from files can tell. From left to right, a run for each font
  // it takes.
  shape?(text: string, font: Font, options?: TextOptions): readonly GlyphRun[];
  // The file of the font that is used for a family, where there is one: for what only that can tell, such as how the font
  // wants formulas to be set (math.ts).
  file?(font: Font): FontFile | undefined;
  // How far what is seen of a text reaches above and below its line, in points: for whoever has no outlines to tell it by.
  ink?(text: string, font: Font): { readonly above: number; readonly below: number };
  // The same with what a document says about its fonts, and those in its file: see `fontsFor` in document-fonts.ts. They
  // share what they have measured. For the same `own` always the same object.
  with?(own: DocumentFonts): Fonts;
}

export interface GlyphRun {
  readonly face: FontFace;
  readonly glyphs: readonly Glyph[];       // their clusters are places in the whole text
  readonly bolder?: boolean;                  // the family has no bold, or no italic: whoever draws makes one up
  readonly slanted?: boolean;
}

export type { MadeGlyph } from './font-file.ts';

// A font file (font-file.ts), as far as PDF and SVG need it. The same object each time, for it stands for the font in the file.
export type FontFace = Pick<FontFile, 'kind' | 'names' | 'measures' | 'glyphCount' | 'glyph' | 'advance' | 'outline' | 'subset' | 'table'>;

export interface TextOptions {
  readonly rtl?: boolean;
  // OpenType features to switch on ('smcp') or off ('-liga'). Kerning and the usual ligatures are on unless switched off,
  // as in CSS. The same list goes into `TextItem.features`.
  readonly features?: readonly string[];
  readonly language?: string;           // picks between the shapes of Chinese, Japanese and Korean fonts
  readonly advanceSteps?: number;       // steps per em, when individual glyph advances are rounded
}

// In points at the font's size; both `ascent` and `descent` are positive.
export interface FontMetrics {
  readonly ascent: number;
  readonly descent: number;
  readonly lineGap: number;
  readonly underlinePosition: number;   // of the line's middle, below the baseline
  readonly underlineThickness: number;
  readonly strikePosition: number;      // of the line's middle, above the baseline
  readonly xHeight: number;
  readonly capHeight: number;
  readonly wordGap?: number;            // the gap in Word, where that is not `lineGap`: it gives the fonts of East Asia more room
  readonly wordLine?: { readonly ascent: number; readonly descent: number }; // when Word uses the horizontal measures instead
  readonly size?: number;               // the font's: lines on slides go by it
}

// How many leaders or fill characters fit. A missing glyph may have no advance.
// Keep an unusable measurement from allocating an unbounded run of invisible text.
export function repetitions(room: number, advance: number, tolerance = 0): number {
  const count = Math.floor(room / advance + tolerance);
  return advance > 0 && count > 0 && count <= 65_536 ? count : 0;
}
