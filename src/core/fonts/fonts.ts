// What layout needs to know about fonts. There are two sources: a canvas, which measures with the fonts the browser
// has (canvas-fonts.ts), and font files (file-fonts.ts), which also give glyphs and outlines for PDF and for text turned
// into shapes. Tests of layout use fixed-fonts.ts, where every letter is half as wide as the font is large.
//
// Layouts are remembered by the `Fonts` they were made with: when more fonts have loaded, make a new one.
import type { Font } from '../paint/scene.ts';

export interface Fonts {
  // How far the text advances, in points, without letter spacing. Characters the font does not have are measured in the
  // one that will stand in for them.
  width(text: string, font: Font, options?: TextOptions): number;
  // Of the font a document names, though another may be drawn in its place. Given a text, with room for the fonts that
  // stand in for characters this one lacks, as far as that can be known.
  metrics(font: Font, text?: string): FontMetrics;
  // The family that is really used for a family a document names: 'Carlito' for 'Calibri' where Calibri is missing.
  resolve(family: string): string;
}

export interface TextOptions {
  readonly rtl?: boolean;
  // OpenType features to switch on ('smcp') or off ('-liga'). Kerning and the usual ligatures are on unless switched off,
  // as in CSS. The same list goes into `TextItem.features`.
  readonly features?: readonly string[];
  readonly language?: string;           // picks between the shapes of Chinese, Japanese and Korean fonts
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
}
