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
import type { SlidesOptions, SlidesUi } from './ui.ts';
import { SlidesView } from './view.ts';

export type { SlideCommand, SlideDrawingCommand, SlidesOptions, SlidesUi, SlideTextCommand } from './ui.ts';
export { SLIDES_TOOLBARS } from './toolbars.ts';
export type { Control, Entries, Item, Look, Option } from '../kit/control.ts';
export type { Bar, Toolbars } from '../kit/toolbars.ts';

const computerFonts = async (): Promise<WebFonts> => (await import('../text/computer-fonts.ts')).computerFonts();

// What is loaded once the slide is seen. `prepareSlides` has it fetched before that, for who expects that somebody opens a presentation soon.
const parts = () => Promise.all([import('./ui.ts'), import('./editing.ts')]);
export const prepareSlides = async (): Promise<void> => { await parts(); };

export async function openSlides(host: HTMLElement, presentation: Presentation, options: SlidesOptions = {}): Promise<SlidesUi> {
  const [web, painters] = await Promise.all([options.fonts ?? computerFonts(), loadPainters(presentation)]);
  let ui: SlidesUi | undefined;
  // The slide is seen while what it takes to change it is still on its way.
  const shell = new Shell<SlidesUi>(host, undefined as never, options, !options.readOnly);
  addStyles(shell.root, STYLES);
  const view = new SlidesView(shell.main, presentation, {
    web, environment: { fonts: web.fonts, now: new Date(), prompts: !options.readOnly, ...painters }, zoom: options.zoom,
    resized: () => { if (ui) ui.zoom.fit = view.fit; },
  });
  view.below.append(shell.foot);
  try {
    const [{ SlidesUi: Ui }, { equip }] = await parts();
    ui = new Ui(presentation, options, (made) => {
      (shell as { on: SlidesUi }).on = made;
      return { shell, view };
    });
    ui.zoom.fit = view.fit;
    equip(shell, ui);
    shell.done();
    return ui;
  } catch (error) {
    view.stop();
    shell.stop();
    throw error;
  }
}
