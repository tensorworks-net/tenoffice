// Prints a document from a browser. Loaded when somebody asks for it.
import { type PrintOptions, printPages } from './core/paint/print/index.ts';
import type { AnyDocument } from './index.ts';
import { imagesOn, pagesToPrint, type PrintedOptions } from './printed.ts';

export type PrintDocumentOptions = PrintedOptions & Omit<PrintOptions, 'images' | 'fonts'>;

export async function printDocument(document: AnyDocument, options: PrintDocumentOptions): Promise<void> {
  const { title = document.properties?.title, language = document.properties?.language } = options, pages = await pagesToPrint(document, options);
  return printPages(pages, { ...options, range: undefined, images: await imagesOn(pages, document, options), title, language });
}
