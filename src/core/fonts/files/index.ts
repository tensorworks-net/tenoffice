// Fonts from files, which measure without a browser and can be put into a PDF.
//
//   const fonts = fileFonts((await Promise.all(urls.map(fetchBytes))).flatMap(readFonts));
export { fileFonts, type FaceSource, type FileFonts, type FileFontsOptions } from '../file-fonts.ts';
export { FontError, readFonts, type FontFile } from '../font-file.ts';
