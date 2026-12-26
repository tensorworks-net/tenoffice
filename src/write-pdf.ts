// A document as a PDF, with all that a reader can do with one. Loaded when somebody asks for it.
import type { WriteOptions } from './core/document/document.ts';
import { decoded } from './core/paint/images.ts';
import { type PdfOptions, toPdfDecoding } from './core/paint/pdf.ts';
import type { AnyDocument } from './index.ts';
import { pagesToPrint, printed, type PrintedOptions } from './printed.ts';

export interface WritePdfOptions extends PrintedOptions, Omit<PdfOptions, 'fonts' | 'images'>, WriteOptions {
  readonly title?: string;                 // instead of the document's own
  readonly language?: string;              // likewise: 'en-US'
  readonly comments?: boolean;             // as notes to be opened. Default: they are left out
}

export async function writePdf(document: AnyDocument, options: WritePdfOptions): Promise<Uint8Array<ArrayBuffer>> {
  const { title, language, properties = document.properties, comments, forms, accessible, archive } = options;
  const live = { notes: comments, fields: forms, descriptions: accessible || archive === 'a' }, { pages, images, fonts } = await printed(document, options, (options) => pagesToPrint(document, options, live));
  const given = { ...options, range: undefined, images, fonts, properties: { ...properties, ...(title !== undefined && { title }), ...(language !== undefined && { language }) } };
  return toPdfDecoding(pages, given, (image) => decoded(image, { decode: options.decode }));
}
