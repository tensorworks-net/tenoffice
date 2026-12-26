// The fonts a layout measures with: those of the browser, through a canvas.
//
//   const fonts = canvasFonts();
//
// What a document says about its own is in `fontsFor(document, fonts)`, and `addDocumentFonts(document)` gives those that are in
// its file to the browser. The same fonts for everybody, from a server, are core/fonts/web. Font files, for a PDF or where there is no canvas,
// are core/fonts/files.
export { canvasFonts, type CanvasFontsOptions } from './canvas-fonts.ts';
export { addDocumentFonts, documentFonts, type DocumentFonts, type EmbeddedFace, fontsFor } from './document-fonts.ts';
export type { FaceSet } from './faces.ts';
export type { FontMetrics, Fonts, TextOptions } from './fonts.ts';
export type { FontHint, FontKind, SubstituteOptions } from './substitutes.ts';
export { fontsUsed, type UsedFont } from './used.ts';
