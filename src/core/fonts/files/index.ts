// Fonts from files, which measure without a browser and can be put into a PDF.
//
//   const fonts = fileFonts((await Promise.all(urls.map(fetchBytes))).flatMap(readFonts));
import { provideAll } from '../all-extras.ts';
import { type FaceSource, type FileFonts, type FileFontsOptions, fileFonts as fontsOf } from '../file-fonts.ts';
import { type FontFile, readFonts as readFiles } from '../font-file.ts';

export type { FaceSource, FileFonts, FileFontsOptions } from '../file-fonts.ts';
export { FontError, type FontFile } from '../font-file.ts';

export function fileFonts(faces: Iterable<FontFile | FaceSource>, options?: FileFontsOptions): FileFonts {
  provideAll();
  return fontsOf(faces, options);
}

// The fonts in a file. A collection has several, any other file one. `borrowed`: it came in a document, for whoever reads
// that; `measures.embeddable` then says whether it may be passed on.
export function readFonts(data: Uint8Array, borrowed?: boolean): FontFile[] {
  provideAll();
  return readFiles(data, borrowed);
}
