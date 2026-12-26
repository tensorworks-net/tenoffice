// Prints a document from a browser. Loaded when somebody asks for it.
import { type PrintOptions, printPages } from './core/paint/print/index.ts';
import type { AnyDocument } from './index.ts';
import { pagesToPrint, printed, type PrintedOptions } from './printed.ts';

export type PrintDocumentOptions = PrintedOptions & Omit<PrintOptions, 'images' | 'fonts'>;

export async function printDocument(document: AnyDocument, options: PrintDocumentOptions): Promise<void> {
  const { title = document.properties?.title, language = document.properties?.language } = options, { pages, images, fonts } = await printed(document, options, (options) => pagesToPrint(document, options));
  return printPages(pages, { ...options, range: undefined, images, fonts, title, language });
}
