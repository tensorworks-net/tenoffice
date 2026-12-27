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
import type { WordOptions, WordUi } from './ui.ts';
import { WordView } from './view.ts';

export type { WordCommand, WordOptions, WordUi } from './ui.ts';
export { WORD_TOOLBARS } from './toolbars.ts';
export type { Control, Entries, Item, Look, Option } from '../kit/control.ts';
export type { Bar, Toolbars } from '../kit/toolbars.ts';

const computerFonts = async (): Promise<WebFonts> => (await import('../text/computer-fonts.ts')).computerFonts();

// What is loaded once the document is seen. `prepareWord` has it fetched before that, for who expects that somebody opens a document soon.
const parts = () => Promise.all([import('./ui.ts'), import('./editing.ts')]);
export const prepareWord = async (): Promise<void> => { await parts(); };

export async function openWord(host: HTMLElement, document: WordDocument, options: WordOptions = {}): Promise<WordUi> {
  const [web, painters] = await Promise.all([options.fonts ?? computerFonts(), loadPainters(document)]);
  let ui: WordUi | undefined;
  // The pages are seen while what it takes to write in them is still on its way.
  const shell = new Shell<WordUi>(host, undefined as never, options, !options.readOnly);
  const view = new WordView(document, { web, options: { fonts: web.fonts, hyphenate: web.hyphenate, ...painters }, scale: options.zoom ?? 1, resized: () => { ui?.shell.done(); } });
  shell.main.prepend(view.scroller);
  try {
    const [{ WordUi: Ui }, { equip }] = await parts();
    ui = new Ui(document, options, (made) => {
      (shell as { on: WordUi }).on = made;
      return { shell, view };
    });
    equip(shell, ui);
    shell.done();
    return ui;
  } catch (error) {
    view.stop();
    shell.stop();
    throw error;
  }
}
