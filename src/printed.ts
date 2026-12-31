// The pages of a document as somebody wants them on paper, with their pictures: for a PDF, for the printer, for a picture of one.
import type { Fonts } from './core/fonts/fonts.ts';
import type { WebFonts } from './core/fonts/web.ts';
import { type DecodeImage, drawnIn, type Images, imagesIn, loadImages } from './core/paint/images.ts';
import type { LiveParts, PageEnvironment } from './core/paint/pages.ts';
import { pagesInRange } from './core/paint/range.ts';
import type { Page } from './core/paint/scene.ts';
import type { AnyDocument, PagesOptions } from './index.ts';
import type { PagesOptions as SlidePages } from './slides/layout/pages.ts';

export interface PrintedOptions extends Omit<PagesOptions, 'fonts'> {
  readonly fonts: Fonts | WebFonts;        // what `webFonts` gives is loaded as far as it is needed, for which `web.fonts` alone knows no way
  readonly range?: string;                 // of the pages: '1-3, 5, 8-'. Default all
  readonly sheets?: readonly number[];     // of a workbook, from 0. Default: those that are printed
  readonly slides?: SlidePages;            // of a presentation: what is on a page, such as notes or handouts. Default: one slide
  readonly decode?: DecodeImage;           // reads pictures where there is no browser to do it
}

type Settled = PrintedOptions & { readonly fonts: Fonts; readonly picture?: 'svg' | 'raster' };

export interface Printed {
  readonly pages: readonly Page[];
  readonly images: Images;
  readonly fonts: Fonts;
}

// The pages that `make` gives, with all pictures and fonts that are on them. Which fonts these are is known when they are laid out, and
// drawings in the pictures may need others.
export async function printed(document: AnyDocument, options: PrintedOptions, make: (options: Settled) => Promise<readonly Page[]>, hasCanvas = false): Promise<Printed> {
  const web = 'fonts' in options.fonts ? options.fonts : undefined;
  for (;;) {
    const { fonts, hyphenate } = web ?? { fonts: options.fonts as Fonts, hyphenate: undefined }, given = { ...options, fonts, hyphenate: options.hyphenate ?? hyphenate };
    const pages = await make(given), images = await imagesOn(pages, document, given, hasCanvas);
    if (!(await web?.load()) && (!web || (web.fonts === fonts && web.hyphenate === hyphenate))) return { pages, images, fonts }; // others may wait for the same ones
  }
}

// `live` says what a PDF has besides what is seen, and with it the pages say what is on them to those who do not see them.
export const pagesToPrint = async (document: AnyDocument, options: Settled, live?: LiveParts): Promise<readonly Page[]> => [...pagesInRange(await pagesFor(document, options, live), options.range)];

// The pictures on these pages: all of them decoded, for a canvas, or only those that SVG and PDF cannot take as they are.
async function imagesOn(pages: readonly Page[], { media }: AnyDocument, { fonts, decode }: Settled, hasCanvas: boolean): Promise<Images> {
  const on = (find: typeof imagesIn): Set<string> => new Set(pages.flatMap(({ scene }) => [...find(scene)])), options = { fonts, ...(decode && { decode }) };
  if (hasCanvas) return loadImages(media, on(imagesIn), options);
  return new Map([...await loadImages(media, on(imagesIn), { ...options, later: true }), ...await loadImages(media, on(drawnIn), options)]);
}

// Not all of the options, some of which are called what is something else there.
export async function environmentFor(document: AnyDocument, { fonts, hyphenate, now, fileName }: PagesOptions): Promise<PageEnvironment> {
  const { loadPainters } = await import('./core/drawing/paint/load.ts');
  return { fonts, hyphenate, now, fileName, ...await loadPainters(document) };
}

async function pagesFor(document: AnyDocument, options: Settled, parts: LiveParts | undefined): Promise<Iterable<Page>> {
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
    case 'visio': {
      const { pages } = await import('./visio/layout/index.ts');
      return pages(document, options.picture ? { ...environment, printing: options.picture === 'svg' ? false : 'picture' } : environment);
    }
  }
}
