// What the formats of cells say about their fonts beside the name: the family and the charset, which help to find another
// one where a font is missing. The workbook keeps that once for each font.
import type { FontInfo } from '../core/document/document.ts';
import { noteFont, readLook } from '../core/fonts/look.ts';
import type { CellFont, CellFormat, NamedStyle } from './model.ts';

export function noteCellFonts(fonts: Record<string, FontInfo>, cells: Iterable<CellFont | undefined>): Record<string, FontInfo> {
  for (const { font, family = 0, charset } of new Set([...cells].filter((cell) => cell !== undefined))) {
    if (font?.latin) noteFont(fonts, font.latin, readLook(family << 4, charset || undefined));
  }
  return fonts;
}

export const cellFontsOf = (formats: Iterable<CellFormat | undefined>, styles: Readonly<Record<string, NamedStyle>>): (CellFont | undefined)[] =>
  [...Object.values(styles).map(({ format }) => format.font), ...[...formats].map((format) => format?.font)];

export const withFonts = (fonts: Record<string, FontInfo> | undefined): { readonly fonts?: Readonly<Record<string, FontInfo>> } =>
  (fonts && Object.keys(fonts).length ? { fonts } : {});
