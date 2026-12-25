// The fonts a layout measures with: those of the browser, through a canvas.
//
//   const fonts = canvasFonts(new OffscreenCanvas(1, 1).getContext('2d')!);
//
// What a document says about its own is in `fontsFor(document, fonts)`. Font files, for a PDF or where there is no canvas,
// are core/fonts/files.
export { canvasFonts, type CanvasFontsOptions } from './canvas-fonts.ts';
export { documentFonts, type DocumentFonts, type EmbeddedFace, fontsFor } from './document-fonts.ts';
export type { FontMetrics, Fonts, TextOptions } from './fonts.ts';
export type { FontHint, FontKind, SubstituteOptions } from './substitutes.ts';
