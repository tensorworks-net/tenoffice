// A picture of a page, a slide, or of some of the drawings in a document: a shape, a chart. Loaded when somebody asks for one.
import { DocumentError } from './core/error.ts';
import { around, only, pictureOf, type PictureOptions } from './core/paint/picture/index.ts';
import type { Page } from './core/paint/scene.ts';
import type { AnyDocument, PagesOptions } from './index.ts';
import { environmentFor, pagesToPrint, printed, type PrintedOptions } from './printed.ts';

export interface WritePictureOptions extends Omit<PrintedOptions, 'range'>, Omit<PictureOptions, 'images' | 'fonts'> {
  readonly page?: number;                  // from 1, of those that are printed. Default the first
  readonly drawings?: readonly string[];   // the ids of shapes, pictures or charts: only these, on nothing (`paper`), with no more around them than they need
  readonly on?: number;                    // the slide, the sheet or the page of a drawing that they are on, from 0. Default the first that has them
}

export async function writePicture(document: AnyDocument, options: WritePictureOptions): Promise<Uint8Array<ArrayBuffer>> {
  const { drawings, page: number = 1, type } = options;
  const { pages: [page], images, fonts } = await printed(document, options, async (options) => {
    if (!drawings) return pagesToPrint(document, { ...options, range: String(number), picture: type === 'svg' ? 'svg' : 'raster' });
    const page = await pageOf(document, new Set(drawings), options);
    return page ? [page] : [];
  }, options.type !== 'svg');
  if (!page) throw new DocumentError('unsupported', 'There is nothing to see of these drawings');
  return pictureOf(page, { ...(drawings && { paper: false }), ...options, images, fonts });
}

async function pageOf(document: AnyDocument, ids: ReadonlySet<string>, options: WritePictureOptions & PagesOptions): Promise<Page | undefined> {
  const environment = await environmentFor(document, options);
  // What a drawing is painted for is itself, or on a slide what says which it is.
  const isWanted = (source: unknown): boolean => { const { id, shape = id } = (source ?? {}) as { readonly id?: string; readonly shape?: string }; return shape !== undefined && ids.has(shape); };
  switch (document.kind) {
    case 'slides': {
      const { paintSlide } = await import('./slides/layout/index.ts'), slides = options.on === undefined ? document.slides : document.slides.slice(options.on, options.on + 1);
      for (const slide of slides) { const found = only(paintSlide(document, slide, environment), isWanted); if (found) return found; }
      return undefined;
    }
    case 'sheets': {
      const [{ prepare, geometryOf }, { paintDrawings, placedDrawings }] = await Promise.all([import('./sheets/layout/index.ts'), import('./sheets/layout/drawings.ts')]), ready = await prepare(document, environment);
      for (const [index, sheet] of document.sheets.entries()) {
        if (index !== (options.on ?? index)) continue;
        const geometry = geometryOf(document, sheet, options.fonts), placed = placedDrawings(sheet, geometry).filter(({ item }) => ids.has(item.drawing.id));
        const found = placed.length ? around(paintDrawings(document, index, placed, geometry, ready)) : undefined;
        if (found) return found;
      }
      return undefined;
    }
    case 'visio': {
      const { pages } = await import('./visio/layout/index.ts');
      let index = 0;
      for (const page of pages(document, { ...environment, printing: options.type === 'svg' ? false : 'picture' })) { const found = index++ === (options.on ?? index - 1) ? only(page.scene, isWanted) : undefined; if (found) return found; }
      return undefined;
    }
    case 'word': {
      const { pages } = await import('./word/layout/index.ts');
      for (const { scene } of pages(document, environment)) { const found = only(scene, isWanted); if (found) return found; }
      return undefined;
    }
  }
}
