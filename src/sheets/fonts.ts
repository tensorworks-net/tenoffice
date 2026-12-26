// What the formats of cells say about their fonts beside the name: the family and the charset, which help to find another
// one where a font is missing. The workbook keeps that once for each font.
import type { FontInfo } from '../core/document/document.ts';
import { noteFont, readLook } from '../core/fonts/look.ts';
import { NORMAL } from './format.ts';
import type { CellFont, CellFormat, NamedStyle } from './model.ts';

export function noteCellFonts(fonts: Record<string, FontInfo>, cells: Iterable<CellFont | undefined>): Record<string, FontInfo> {
  for (const { font, family = 0, charset } of new Set([...cells].filter((cell) => cell !== undefined))) {
    if (font?.latin) noteFont(fonts, font.latin, readLook(family << 4, charset || undefined));
  }
  return fonts;
}

// First that of cells that name none, for what is said first holds. The others in an order that does not depend on the
// file's lists: where they do not agree on a font, it is the same after saving, which writes the lists anew.
export function cellFontsOf(
  formats: Iterable<CellFormat | undefined>,
  styles: Readonly<Record<string, NamedStyle>>,
): (CellFont | undefined)[] {
  const others = [...new Set([...Object.values(styles).map(({ format }) => format.font), ...[...formats].map((format) => format?.font)])];
  const rank = (font: CellFont | undefined): number => (font?.family ?? 0) * 256 + (font?.charset ?? 0);
  return [styles[NORMAL]?.format.font, ...others.sort((a, b) => rank(a) - rank(b))];
}

export const withFonts = (fonts: Record<string, FontInfo> | undefined): { readonly fonts?: Readonly<Record<string, FontInfo>> } =>
  (fonts && Object.keys(fonts).length ? { fonts } : {});
