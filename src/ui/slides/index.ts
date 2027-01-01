// A presentation to look at and to work on, with toolbars, in an element of any page:
//
//   const ui = await openSlides(element, await read(data), { fonts: webFonts('/fonts/') });
//   ui.document;                          // as it is now, for `write`
//   ui.present(true);                     // the show, from the first slide
//   ui.stop();
//
// The toolbars are data (`SLIDES_TOOLBARS`), and what is in them is found by its name in a list to which others can be added
// (`Control`), so an application can have its own, and whoever works with it can put them together in another way.
import type { WebFonts } from '../../core/fonts/web.ts';
import { loadPainters } from '../../slides/layout/painters.ts';
import type { Presentation } from '../../slides/model.ts';
import { Shell } from '../kit/shell.ts';
import { addStyles } from '../kit/styles.ts';
import { STYLES } from './styles.ts';
import { SLIDES_TOOLBARS } from './toolbars.ts';
import type { SlidesOptions, SlidesUi } from './ui.ts';
import { SlidesView } from './view.ts';

export type { ToldShow } from '../../slides/show/told.ts';
export type { Others, SelectionSign } from '../kit/together.ts';
export type { SlidePlace } from './together.ts';
export type { SlideCommand, SlideDrawingCommand, SlidesOptions, SlidesUi, SlideTextCommand } from './ui.ts';
export { SLIDES_TOOLBARS } from './toolbars.ts';
export type { Control, Entries, Item, Look, Option } from '../kit/control.ts';
export type { Bar, Toolbars } from '../kit/toolbars.ts';

const computerFonts = async (): Promise<WebFonts> => (await import('../text/computer-fonts.ts')).computerFonts();

// What it takes to change the slides.
const parts = () => Promise.all([import('./ui.ts'), import('./editing.ts')]);

// For who expects that somebody opens a presentation soon: what that takes is fetched. With an element in the page that nobody sees, one is
// opened and closed there as well, so that the next has its fonts, and is opened by a browser that has done all of it before.
export async function prepareSlides(host?: HTMLElement, { changes: _changes, ...options }: SlidesOptions = {}): Promise<void> {
  if (!host) { await parts(); return; }
  const { createPresentation } = await import('../../slides/create.ts');
  (await openSlides(host, createPresentation(), options)).stop();
}

export async function openSlides(host: HTMLElement, presentation: Presentation, options: SlidesOptions = {}): Promise<SlidesUi> {
  const rest = parts();                    // on its way while the slide is laid out
  rest.catch(() => {});                    // said below
  const editor = options.changes && (await rest)[0].editorFor(presentation, options);
  if (editor) presentation = editor.document;
  const [web, painters] = await Promise.all([options.fonts ?? computerFonts(), loadPainters(presentation)]);
  let ui: SlidesUi | undefined;
  const shell = new Shell<SlidesUi>(host, undefined as never, options, SLIDES_TOOLBARS);
  addStyles(shell.root, STYLES);
  const view = new SlidesView(shell.main, presentation, {
    web, environment: { fonts: web.fonts, now: new Date(), prompts: !options.readOnly, ...painters }, zoom: options.zoom, page: options.page,
    resized: () => { if (ui) ui.zoom.fits = view.fits; },
  });
  view.below.append(shell.foot);
  view.start();
  const equipped = (async (): Promise<SlidesUi> => {
    const [{ SlidesUi: Ui }, { equip }] = await rest;
    ui = new Ui(presentation, options, (made) => {
      (shell as { on: SlidesUi }).on = made;
      return { shell, view };
    }, editor);
    ui.zoom.fits = view.fits;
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
