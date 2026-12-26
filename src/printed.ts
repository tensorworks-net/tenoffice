// The pages of a document as somebody wants them on paper, with their pictures: for a PDF, for the printer, for a picture of one.
import { type DecodeImage, type Images, imagesIn, loadImages } from './core/paint/images.ts';
import type { LiveParts, PageEnvironment } from './core/paint/pages.ts';
import { pagesInRange } from './core/paint/range.ts';
import type { Page } from './core/paint/scene.ts';
import type { AnyDocument, PagesOptions } from './index.ts';
import type { PagesOptions as SlidePages } from './slides/layout/pages.ts';

export interface PrintedOptions extends PagesOptions {
  readonly range?: string;                 // of the pages: '1-3, 5, 8-'. Default all
  readonly sheets?: readonly number[];     // of a workbook, from 0. Default: those that are printed
  readonly slides?: SlidePages;            // of a presentation: what is on a page, such as notes or handouts. Default: one slide
  readonly decode?: DecodeImage;           // reads pictures where there is no browser to do it
}

export interface Printed {
  readonly pages: readonly Page[];
  readonly images: Images;
}

// `live` says what a PDF has besides what is seen, and with it the pages say what is on them to those who do not see them.
export async function printedPages(document: AnyDocument, options: PrintedOptions, live?: LiveParts, load = imagesOn): Promise<Printed> {
  // The pictures have to be there before the first page is drawn, so all pages are made first.
  const pages = [...pagesInRange(await pagesFor(document, options, live), options.range)];
  return { pages, images: await load(pages, document, options) };
}

export const imagesOn = (pages: readonly Page[], { media }: AnyDocument, { fonts, decode }: PrintedOptions, { find = imagesIn, later = false } = {}): Promise<Images> =>
  loadImages(media, new Set(pages.flatMap(({ scene }) => [...find(scene)])), { fonts, later, ...(decode && { decode }) });

// Not all of the options, some of which are called what is something else there.
export async function environmentFor(document: AnyDocument, { fonts, hyphenate, now, fileName }: PagesOptions): Promise<PageEnvironment> {
  const { loadPainters } = await import('./core/drawing/paint/load.ts');
  return { fonts, hyphenate, now, fileName, ...await loadPainters(document) };
}

async function pagesFor(document: AnyDocument, options: PrintedOptions, parts: LiveParts | undefined): Promise<Iterable<Page>> {
  const environment = await environmentFor(document, options);
  const isLive = parts?.notes || parts?.fields;
  switch (document.kind) {
    case 'word': {
      const [{ pages }, access, live] = await Promise.all([import('./word/layout/index.ts'), parts && import('./word/layout/access/index.ts'), isLive ? import('./word/layout/live.ts') : undefined]);
      return pages(document, { ...environment, access: access?.accessPage, live: live?.livePage(parts!) });
    }
    case 'sheets': {
      const [{ pages, prepare }, live] = await Promise.all([import('./sheets/layout/index.ts'), isLive || parts?.descriptions ? import('./sheets/layout/print/live.ts') : undefined]);
      return pages(document, { ...await prepare(document, environment), live: live?.livePage(parts!) }, options.sheets);
    }
    case 'slides': {
      const [{ pages }, access, live] = await Promise.all([import('./slides/layout/index.ts'), parts && import('./slides/layout/access/index.ts'), isLive ? import('./slides/layout/live.ts') : undefined]);
      return pages(document, { ...environment, access: access?.accessSlide, live: live?.livePage(parts!) }, options.slides);
    }
  }
}
