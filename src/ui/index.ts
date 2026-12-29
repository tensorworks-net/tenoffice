// Opens a document of any kind to work in, for an application that takes whatever it is given. Only the interface for what the document
// turns out to be is loaded. One that is for a single kind takes `ui/word`, `ui/sheets`, `ui/slides` or `ui/visio` itself.
import type { AnyDocument } from '../index.ts';
import type { Presentation } from '../slides/model.ts';
import type { Workbook } from '../sheets/model.ts';
import type { VisioDocument } from '../visio/model.ts';
import type { WordDocument } from '../word/model.ts';
import type { OfficeOptions } from './kit/shell.ts';
import type { SheetsOptions, SheetsUi } from './sheets/index.ts';
import type { SlidesOptions, SlidesUi } from './slides/index.ts';
import type { ChartUi, VisioOptions } from './visio/index.ts';
import type { WordOptions, WordUi } from './word/index.ts';

export type { Toolbars } from './kit/toolbars.ts';
export type OfficeUi = WordUi | SheetsUi | SlidesUi | ChartUi;

// What can be said without knowing the kind. Toolbars, controls and menus are of one kind, so they are given under its name.
export interface AnyOptions extends Omit<OfficeOptions<never>, 'toolbars' | 'onToolbars' | 'controls' | 'menu'> {
  readonly word?: WordOptions;
  readonly sheets?: SheetsOptions;
  readonly slides?: SlidesOptions;
  readonly visio?: VisioOptions;
}

export async function openOffice(host: HTMLElement, document: WordDocument, options?: AnyOptions): Promise<WordUi>;
export async function openOffice(host: HTMLElement, document: Workbook, options?: AnyOptions): Promise<SheetsUi>;
export async function openOffice(host: HTMLElement, document: Presentation, options?: AnyOptions): Promise<SlidesUi>;
export async function openOffice(host: HTMLElement, document: VisioDocument, options?: AnyOptions): Promise<ChartUi>;
export async function openOffice(host: HTMLElement, document: AnyDocument, options?: AnyOptions): Promise<OfficeUi>;
export async function openOffice(host: HTMLElement, document: AnyDocument, { word, sheets, slides, visio, ...all }: AnyOptions = {}): Promise<OfficeUi> {
  switch (document.kind) {
    case 'word': return (await import('./word/index.ts')).openWord(host, document, { ...all, ...word });
    case 'sheets': return (await import('./sheets/index.ts')).openSheets(host, document, { ...all, ...sheets });
    case 'slides': return (await import('./slides/index.ts')).openSlides(host, document, { ...all, ...slides });
    case 'visio': return (await import('./visio/index.ts')).openVisio(host, document, { ...all, ...visio });
  }
}
