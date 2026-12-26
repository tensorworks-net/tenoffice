// Opens any office file, shows its pages, and saves it again. Only the code for what the file turns out to be is loaded. An application that
// is for one kind of document only takes that one's module instead: `tenoffice/word`, `tenoffice/sheets`, `tenoffice/slides`.
import type { WriteOptions } from './core/document/document.ts';
import type { OpenOptions, SavedAs } from './core/document/files.ts';
import { DocumentError } from './core/error.ts';
import { appOf, extensionOf, sniffFile } from './core/package/kinds.ts';
import { unlockOoxml } from './core/package/unlock.ts';
import type { Fonts } from './core/fonts/fonts.ts';
import type { DecodeImage } from './core/paint/images.ts';
import type { PdfOptions } from './core/paint/pdf.ts';
import type { Page } from './core/paint/scene.ts';
import type { Workbook, WorkbookFormat } from './sheets/index.ts';
import type { Presentation, PresentationFormat } from './slides/index.ts';
import type { WordDocument, WordFormat } from './word/index.ts';

// For files from strangers: see docs/architecture.md
export { LIMITS, setLimits, type Limits } from './core/limits.ts';
export { safeLink } from './core/links.ts';
export { sniff } from './core/package/sniff.ts';
export { DocumentError };
export type { OpenOptions, Presentation, PresentationFormat, SavedAs, WordDocument, WordFormat, Workbook, WorkbookFormat, WriteOptions };

export type AnyDocument = WordDocument | Workbook | Presentation; // `kind` tells which

export interface PagesOptions {
  readonly fonts: Fonts;
  readonly now?: Date;                     // for fields and functions that say what day it is
  readonly fileName?: string;              // for fields that say it
}

export interface WritePdfOptions extends PagesOptions, Omit<PdfOptions, 'fonts' | 'images'> {
  readonly decode?: DecodeImage;           // where there is no browser to do it
}

// Not all of an application, which has more in it than it takes to open a file.
const APPS = {
  word: () => import('./word/files.ts'),
  sheets: () => import('./sheets/files.ts'),
  slides: () => import('./slides/files.ts'),
};

export async function read(data: Uint8Array, options: OpenOptions = {}): Promise<AnyDocument> {
  const { name = '', password } = options;
  let found = await sniffFile(data, name);
  if (found?.format === 'ooxml') { // behind a password, which hides what it is
    data = await unlockOoxml(data, password);
    found = await sniffFile(data, name);
  }
  const app = found?.app ?? appOf(extensionOf(name));
  if (!app) throw new DocumentError('unsupported', found ? `Files of the format ${found.format} cannot be opened` : 'This is no office document');
  return (await APPS[app]()).read(data, options);
}

export async function write(document: WordDocument, format?: WordFormat, options?: WriteOptions): Promise<Uint8Array<ArrayBuffer>>;
export async function write(document: Workbook, format?: WorkbookFormat, options?: WriteOptions): Promise<Uint8Array<ArrayBuffer>>;
export async function write(document: Presentation, format?: PresentationFormat, options?: WriteOptions): Promise<Uint8Array<ArrayBuffer>>;
export async function write(document: AnyDocument, format: 'pdf', options: WritePdfOptions): Promise<Uint8Array<ArrayBuffer>>;
export async function write(document: AnyDocument, format?: string, options?: WriteOptions & Partial<WritePdfOptions>): Promise<Uint8Array<ArrayBuffer>> {
  if (format === 'pdf') return writePdf(document, options as WritePdfOptions);
  switch (document.kind) {
    case 'word': return (await APPS.word()).write(document, format as WordFormat, options);
    case 'sheets': return (await APPS.sheets()).write(document, format as WorkbookFormat, options);
    case 'slides': return (await APPS.slides()).write(document, format as PresentationFormat, options);
  }
}

// The formats that a document can be written in, for somebody to choose from: `id` is what `write` wants, and the first of `extensions`
// is for the name of the file.
export const formatsOf = async ({ kind }: AnyDocument): Promise<readonly SavedAs[]> => (await APPS[kind]()).savedAs();

// The pages of a document as they would be printed, or its slides: to be looked at with core/paint. They are made when they
// are asked for. Whoever edits, or scrolls through a sheet, uses the layout of the application.
export async function pagesOf(document: AnyDocument, options: PagesOptions): Promise<Iterable<Page>> {
  const { loadPainters } = await import('./core/drawing/paint/load.ts'), environment = { ...options, ...await loadPainters(document) };
  switch (document.kind) {
    case 'word': return (await import('./word/layout/index.ts')).pages(document, environment);
    case 'sheets': {
      const { pages, prepare } = await import('./sheets/layout/index.ts');
      return pages(document, await prepare(document, environment));
    }
    case 'slides': return (await import('./slides/layout/index.ts')).pages(document, environment);
  }
}

// Without a canvas, as in Node, shadows and other effects are left out if there is no `createCanvas`.
const offscreen = (width: number, height: number) => new OffscreenCanvas(width, height);

async function writePdf(document: AnyDocument, options: WritePdfOptions & WriteOptions): Promise<Uint8Array<ArrayBuffer>> {
  if (options.password) throw new DocumentError('unsupported', 'A PDF cannot have a password');
  const { fonts, decode, properties = document.properties, createCanvas = typeof OffscreenCanvas === 'undefined' ? undefined : offscreen } = options;
  const [pages, { toPdf }, { imagesIn, loadImages }] = await Promise.all([
    pagesOf(document, options).then((pages) => [...pages]), import('./core/paint/pdf.ts'), import('./core/paint/images.ts'),
  ]);
  const images = await loadImages(document.media, new Set(pages.flatMap(({ scene }) => [...imagesIn(scene)])), { fonts, ...(decode && { decode }) });
  return toPdf(pages, { ...options, properties, images, ...(createCanvas && { createCanvas }) });
}
