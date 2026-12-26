// Opens any file for somebody to work in it, and saves it. What it takes for a kind of document is loaded when there is one.
import type { Component } from 'svelte';
import { DocumentError, formatsOf, pagesOf, read, write, type AnyDocument, type Presentation, type SavedAs, type WordDocument, type Workbook, type WriteOptions } from '@tensorworks-net/tenoffice';
import type { Editor } from '@tensorworks-net/tenoffice/core/edit';
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { webFonts, type WebFonts } from '@tensorworks-net/tenoffice/core/fonts/web';
import type { PresentationSelection } from '@tensorworks-net/tenoffice/slides/input';
import type { WorkbookSelection } from '@tensorworks-net/tenoffice/sheets/input';
import type { WordSelection } from '@tensorworks-net/tenoffice/word/input';
import { officeIn, type Office } from '@tensorworks-net/tenoffice/worker';

export interface Opened {
  readonly name: string;
  readonly isLarge: boolean;
  readonly editor: Editor<AnyDocument>;
  readonly View: Component<any>;
  readonly props: object;
}

// What tools/fonts/pack.ts makes, if it is in public/fonts. Without it a document has the fonts of the computer that it is seen on.
let hasFonts = true;
const loading: Promise<WebFonts> = webFonts('/fonts/').catch(() => {
  hasFonts = false;
  return { fonts: canvasFonts() as WebFonts['fonts'], hyphenate: () => [], load: async () => false };
});

const KINDS = {
  word: async (document: WordDocument, web: WebFonts) => {
    const [{ default: View }, { editDocument }, { loadPainters }] = await Promise.all([import('./WordPages.svelte'), import('@tensorworks-net/tenoffice/word/edit'), import('@tensorworks-net/tenoffice/word/layout')]);
    const editor = editDocument<WordSelection>(document);
    return { View, editor, props: { editor, web, painters: await loadPainters(document) } };
  },
  sheets: async (workbook: Workbook, web: WebFonts) => {
    const [{ default: View }, { editWorkbook }, { loadPainters, prepare }] = await Promise.all([import('./SheetGrid.svelte'), import('@tensorworks-net/tenoffice/sheets/edit'), import('@tensorworks-net/tenoffice/sheets/layout')]);
    const editor = editWorkbook<WorkbookSelection>(workbook);
    return { View, editor, props: { editor, web, environment: await prepare(workbook, { fonts: web.fonts, ...await loadPainters(workbook) }) } };
  },
  slides: async (presentation: Presentation, web: WebFonts) => {
    const [{ default: View }, { editPresentation }, { loadPainters }] = await Promise.all([import('./Slide.svelte'), import('@tensorworks-net/tenoffice/slides/edit'), import('@tensorworks-net/tenoffice/slides/layout')]);
    const editor = editPresentation<PresentationSelection>(presentation);
    return { View, editor, props: { editor, web, environment: { fonts: web.fonts, ...await loadPainters(presentation) } } };
  },
};

// Reading and writing a large file takes seconds, in which the page would stand still.
const LARGE = 300_000;
let worker: Office | undefined;
const officeFor = (isLarge: boolean): Pick<Office, 'read' | 'write'> =>
  (isLarge ? worker ??= officeIn(new Worker(new URL('./office.worker.ts', import.meta.url), { type: 'module' })) : { read, write: write as Office['write'] });

export async function open(name: string, data: Uint8Array, askPassword: () => string | null): Promise<Opened> {
  const isLarge = data.length > LARGE, office = officeFor(isLarge);
  const readWith = async (password?: string): Promise<AnyDocument> => {
    try {
      return await office.read(data, { name, ...(password !== undefined && { password }) });
    } catch (error) {
      const next = error instanceof DocumentError && error.reason === 'password' ? askPassword() : null;
      if (next === null) throw error;
      return readWith(next);
    }
  };
  const [document, web] = await Promise.all([readWith(), loading]);
  const { View, editor, props } = await KINDS[document.kind](document as never, web);
  return { name, isLarge, View, editor: editor as unknown as Editor<AnyDocument>, props };
}

const PDF: SavedAs = { id: 'pdf', extensions: ['pdf'], type: 'application/pdf' };
export const formats = async ({ editor }: Opened): Promise<readonly SavedAs[]> => [...await formatsOf(editor.document), ...(hasFonts ? [PDF] : [])]; // which has its fonts in it

export async function save({ editor: { document }, isLarge }: Opened, format: SavedAs, options: WriteOptions): Promise<Blob> {
  const data = format === PDF ? await toPdf(document) : await officeFor(isLarge).write(document, format.id, options);
  return new Blob([data as Uint8Array<ArrayBuffer>], { type: format.type });
}

async function toPdf(document: AnyDocument): Promise<Uint8Array> {
  const [{ toPdf }, { imagesIn, loadImages }, web] = await Promise.all([import('@tensorworks-net/tenoffice/core/paint/pdf'), import('@tensorworks-net/tenoffice/core/paint'), loading]);
  let pages;
  do pages = [...await pagesOf(document, { fonts: web.fonts })]; while (await web.load()); // until all letters are there
  return toPdf(pages, { fonts: web.fonts, images: await loadImages(document.media, pages.flatMap(({ scene }) => [...imagesIn(scene)])) });
}
