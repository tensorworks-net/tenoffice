// What layout needs to know about fonts. There are two sources: a canvas, which measures with the fonts the browser
// has (canvas-fonts.ts), and font files (font-file.ts), which also give glyph outlines for PDF and text turned to shapes.
import type { Font } from '../paint/scene.ts';

export interface Fonts {
  // How far the text advances, in points, with the font's kerning and ligatures but without letter spacing.
  width(text: string, font: Font, options?: TextOptions): number;
  metrics(font: Font): FontMetrics;
  // The family that is really used for a family a document names: 'Carlito' for 'Calibri' where Calibri is missing.
  resolve(family: string): string;
}

export interface TextOptions {
  readonly rtl?: boolean;
  readonly features?: readonly string[];
}

// In points at the font's size; both `ascent` and `descent` are positive.
export interface FontMetrics {
  readonly ascent: number;
  readonly descent: number;
  readonly lineGap: number;
  readonly underlinePosition: number;   // of the line's middle, below the baseline
  readonly underlineThickness: number;
  readonly strikePosition: number;      // above the baseline
  readonly xHeight: number;
  readonly capHeight: number;
}
