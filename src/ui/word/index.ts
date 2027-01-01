// A Word document to read and to write in, with toolbars, in an element of any page:
//
//   const ui = await openWord(element, await read(data), { fonts: webFonts('/fonts/') });
//   ui.document;                          // as it is now, for `write`
//   ui.stop();
//
// The toolbars are data (`WORD_TOOLBARS`), and what is in them is found by its name in a list to which others can be added
// (`Control`), so an application can have its own, and whoever writes can put them together in another way.
import type { WebFonts } from '../../core/fonts/web.ts';
import { loadPainters } from '../../core/drawing/paint/load.ts';
import type { WordDocument } from '../../word/model.ts';
import { Shell } from '../kit/shell.ts';
import { WORD_TOOLBARS } from './toolbars.ts';
import type { WordOptions, WordUi } from './ui.ts';
import { WordView } from './view.ts';

export type { Others, SelectionSign } from '../kit/together.ts';
export type { WordPlace } from './together.ts';
export type { WordCommand, WordOptions, WordUi } from './ui.ts';
export { WORD_TOOLBARS } from './toolbars.ts';
export type { Control, Entries, Item, Look, Option } from '../kit/control.ts';
export type { Bar, Toolbars } from '../kit/toolbars.ts';

const computerFonts = async (): Promise<WebFonts> => (await import('../text/computer-fonts.ts')).computerFonts();

// What it takes to write in the document.
const parts = () => Promise.all([import('./ui.ts'), import('./editing.ts')]);

// For who expects that somebody opens a document soon: what that takes is fetched. With an element in the page that nobody sees, one is opened
// and closed there as well, so that the next has its fonts, and is opened by a browser that has done all of it before.
export async function prepareWord(host?: HTMLElement, { changes: _changes, ...options }: WordOptions = {}): Promise<void> {
  if (!host) { await parts(); return; }
  const { createDocument } = await import('../../word/create.ts');
  (await openWord(host, createDocument('Document'), options)).stop();
}

export async function openWord(host: HTMLElement, document: WordDocument, options: WordOptions = {}): Promise<WordUi> {
  const rest = parts();                    // on its way while the pages are laid out
  rest.catch(() => {});                    // said below
  const editor = options.changes && (await rest)[0].editorFor(document, options);
  if (editor) document = editor.document;
  const [web, painters] = await Promise.all([options.fonts ?? computerFonts(), loadPainters(document)]);
  let ui: WordUi | undefined;
  const shell = new Shell<WordUi>(host, undefined as never, options, WORD_TOOLBARS);
  const view = new WordView(document, { web, options: { fonts: web.fonts, hyphenate: web.hyphenate, ...painters }, scale: options.zoom ?? 1, page: options.page, resized: () => { ui?.shell.done(); } });
  shell.main.prepend(view.scroller);
  view.start();
  const equipped = (async (): Promise<WordUi> => {
    const [{ WordUi: Ui }, { equip }] = await rest;
    ui = new Ui(document, options, (made) => {
      (shell as { on: WordUi }).on = made;
      return { shell, view };
    }, editor);
    equip(shell, ui);
    view.now();
    return ui;
  })();
  try {
    await Promise.all([equipped, shell.appear(equipped, view.ready)]);
    return await equipped;
  } catch (error) {
    view.stop();
    shell.stop();
    throw error;
  }
}
