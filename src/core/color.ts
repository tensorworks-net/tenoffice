// Colors as documents say them: outright, by a name from the theme, or left to the application. `resolveColor` turns
// one into what is painted.

export type Rgba = readonly [red: number, green: number, blue: number, alpha: number]; // 0–255, alpha 0–1

export type ColorBase =
  | { readonly rgb: string }      // 'RRGGBB'
  | { readonly theme: ThemeColorName }
  | { readonly system: string; readonly rgb: string }  // 'windowText' and what it was when the file was saved
  | { readonly preset: string }   // 'cornflowerBlue': the CSS names, as DrawingML spells them
  | { readonly indexed: number }  // a place in the workbook's palette
  | { readonly auto: true };      // the application's choice: text that contrasts with what is behind it

// Changes made to the base, in order: DrawingML's names (lumMod, lumOff, tint, shade, alpha…), values as fractions of
// 1, or degrees for hue. `tintShade` is SpreadsheetML's tint, -1 (black) to 1 (white).
export type ColorChange = readonly [name: string, value: number];

export type Color = ColorBase & { readonly changes?: readonly ColorChange[] };

export type ThemeColorName =
  | 'dk1' | 'lt1' | 'dk2' | 'lt2' | 'accent1' | 'accent2' | 'accent3' | 'accent4' | 'accent5' | 'accent6' | 'hlink' | 'folHlink'
  | 'tx1' | 'bg1' | 'tx2' | 'bg2'  // through the color map of the master (slides) or the document
  | 'phClr';                       // the color of the style that is being applied
