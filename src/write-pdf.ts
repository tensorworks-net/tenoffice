// A document as a PDF, with all that a reader can do with one. Loaded when somebody asks for it.
import type { WriteOptions } from './core/document/document.ts';
import { decoded } from './core/paint/images.ts';
import { drawnIn } from './core/paint/pdf/images.ts';
import { type PdfOptions, toPdfDecoding } from './core/paint/pdf.ts';
import type { AnyDocument } from './index.ts';
import { imagesOn, printedPages, type PrintedOptions } from './printed.ts';

export interface WritePdfOptions extends PrintedOptions, Omit<PdfOptions, 'fonts' | 'images'>, WriteOptions {
  readonly title?: string;                 // instead of the document's own
  readonly language?: string;              // likewise: 'en-US'
  readonly comments?: boolean;             // as notes to be opened. Default: they are left out
}

export async function writePdf(document: AnyDocument, options: WritePdfOptions): Promise<Uint8Array<ArrayBuffer>> {
  const { title, language, properties = document.properties, comments, forms, accessible, archive } = options;
  const { pages, images } = await printedPages(document, options, { notes: comments, fields: forms, descriptions: accessible || archive === 'a' }, sparing);
  const given = { ...options, range: undefined, images, properties: { ...properties, ...(title !== undefined && { title }), ...(language !== undefined && { language }) } };
  return toPdfDecoding(pages, given, (image) => decoded(image, options));
}

// Most pictures go into a PDF as they are. Hundreds of photos take gigabytes when all are decoded.
const sparing: typeof imagesOn = async (pages, document, options) =>
  new Map([...await imagesOn(pages, document, options, { later: true }), ...await imagesOn(pages, document, options, { find: drawnIn })]);
