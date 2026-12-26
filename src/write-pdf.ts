// A document as a PDF, with all that a reader can do with one. Loaded when somebody asks for it.
import type { WriteOptions } from './core/document/document.ts';
import { imagesIn, type DecodeImage, loadImages } from './core/paint/images.ts';
import type { LiveParts, PageEnvironment } from './core/paint/pages.ts';
import { type PdfOptions, toPdf } from './core/paint/pdf.ts';
import { pagesInRange } from './core/paint/range.ts';
import type { Page } from './core/paint/scene.ts';
import type { AnyDocument, PagesOptions } from './index.ts';
import type { PagesOptions as SlidePages } from './slides/layout/pages.ts';

export interface WritePdfOptions extends PagesOptions, Omit<PdfOptions, 'fonts' | 'images'>, WriteOptions {
  readonly title?: string;                 // instead of the document's own
  readonly language?: string;              // likewise: 'en-US'
  readonly comments?: boolean;             // as notes to be opened. Default: they are left out
  readonly sheets?: readonly number[];     // of a workbook, from 0. Default: those that are printed
  readonly slides?: SlidePages;            // of a presentation: what is on a page. Default: one slide
  readonly decode?: DecodeImage;           // reads pictures where there is no browser to do it
}

export async function writePdf(document: AnyDocument, options: WritePdfOptions): Promise<Uint8Array<ArrayBuffer>> {
  const { fonts, decode, range, title, language, properties = document.properties } = options;
  // The pictures have to be there before the first page is drawn, so all pages are made first.
  const pages = [...pagesInRange(await pagesFor(document, options), range)];
  const images = await loadImages(document.media, new Set(pages.flatMap(({ scene }) => [...imagesIn(scene)])), { fonts, ...(decode && { decode }) });
  return toPdf(pages, { ...options, range: undefined, images, properties: { ...properties, ...(title !== undefined && { title }), ...(language !== undefined && { language }) } });
}

async function pagesFor(document: AnyDocument, options: WritePdfOptions): Promise<Iterable<Page>> {
  const { loadPainters } = await import('./core/drawing/paint/load.ts'), environment: PageEnvironment = { ...options, ...await loadPainters(document) };
  const isTold = options.accessible || options.archive === 'a', parts: LiveParts = { notes: options.comments, fields: options.forms, descriptions: isTold }, isLive = options.comments || options.forms;
  switch (document.kind) {
    case 'word': {
      const [{ pages }, { accessPage }, live] = await Promise.all([import('./word/layout/index.ts'), import('./word/layout/access/index.ts'), isLive ? import('./word/layout/live.ts') : undefined]);
      return pages(document, { ...environment, access: accessPage, live: live?.livePage(parts) });
    }
    case 'sheets': {
      const [{ pages, prepare }, live] = await Promise.all([import('./sheets/layout/index.ts'), isLive || isTold ? import('./sheets/layout/print/live.ts') : undefined]);
      return pages(document, { ...await prepare(document, environment), live: live?.livePage(parts) }, options.sheets);
    }
    case 'slides': {
      const [{ pages }, { accessSlide }, live] = await Promise.all([import('./slides/layout/index.ts'), import('./slides/layout/access/index.ts'), isLive ? import('./slides/layout/live.ts') : undefined]);
      return pages(document, { ...environment, access: accessSlide, live: live?.livePage(parts) }, options.slides);
    }
  }
}
