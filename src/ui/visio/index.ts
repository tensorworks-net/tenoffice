// A drawing of Visio, or a sketch of Excalidraw, to look at and to work on, with toolbars, in an element of any page:
//
//   const ui = await openVisio(element, await read(data), { fonts: webFonts('/fonts/') });
//   ui.document;                          // as it is now, for `write`
//   ui.stop();
//
// The toolbars are data (`VISIO_TOOLBARS`), and what is in them is found by its name in a list to which others can be added
// (`Control`), so an application can have its own, and whoever works with it can put them together in another way.
import type { WebFonts } from '../../core/fonts/web.ts';
import { loadPainters } from '../../visio/layout/index.ts';
import type { VisioDocument } from '../../visio/model.ts';
import { Shell } from '../kit/shell.ts';
import { addStyles } from '../kit/styles.ts';
import { STYLES } from './styles.ts';
import { VISIO_TOOLBARS } from './toolbars.ts';
import type { ChartUi, VisioOptions } from './ui.ts';
import { ChartView } from './view.ts';

export type { ChartTextCommand, ChartUi, ShapeCommand, VisioOptions } from './ui.ts';
export { VISIO_TOOLBARS } from './toolbars.ts';
export type { Someone } from './others.ts';
export type { Others } from '../kit/together.ts';
export type { ChartPlace } from './place.ts';
export type { ChartSign } from './together.ts';
export type { Control, Entries, Item, Look, Option } from '../kit/control.ts';
export type { Bar, Toolbars } from '../kit/toolbars.ts';

const computerFonts = async (): Promise<WebFonts> => (await import('../text/computer-fonts.ts')).computerFonts();

// What it takes to change the drawing.
const parts = () => Promise.all([import('./ui.ts'), import('./editing.ts')]);

// For who expects that somebody opens a drawing soon: what that takes is fetched. With an element in the page that nobody sees, one is
// opened and closed there as well, so that the next has its fonts, and is opened by a browser that has done all of it before.
export async function prepareVisio(host?: HTMLElement, { changes: _changes, ...options }: VisioOptions = {}): Promise<void> {
  if (!host) { await parts(); return; }
  const { createDrawing } = await import('../../visio/create.ts');
  (await openVisio(host, createDrawing(), options)).stop();
}

export async function openVisio(host: HTMLElement, drawing: VisioDocument, options: VisioOptions = {}): Promise<ChartUi> {
  const rest = parts();                    // on its way while the page is laid out
  rest.catch(() => {});                    // said below
  const editor = options.changes && (await rest)[0].editorFor(drawing, options);
  if (editor) drawing = editor.document;
  const [web, painters] = await Promise.all([options.fonts ?? computerFonts(), loadPainters(drawing)]);
  let ui: ChartUi | undefined;
  const shell = new Shell<ChartUi>(host, undefined as never, options, VISIO_TOOLBARS), toolbars = shell.root.querySelector<HTMLElement>('.to-top')!;
  shell.root.classList.add('to-charts');
  addStyles(shell.root, STYLES);
  let top = toolbars.offsetHeight;
  const view = new ChartView(shell.main, drawing, {
    web, environment: { fonts: web.fonts, now: new Date(), ...painters }, zoom: options.zoom, page: options.page, top: () => top,
    fitted: () => { const wish = ui ? ui.zoom.wish : options.zoom ?? 'page'; return typeof wish === 'string' ? wish : undefined; },
    resized: () => { if (ui) ui.zoom.fits = view.fits; }, strayed: () => { ui?.zoom.stray(); },
  });
  const watch = new ResizeObserver(() => {
    const before = top;
    top = toolbars.offsetHeight;
    shell.root.style.setProperty('--to-over', `${top}px`);
    if (top !== before) view.fitAgain();
  });
  watch.observe(toolbars);
  shell.signal.addEventListener('abort', () => { watch.disconnect(); });
  view.start();
  const equipped = (async (): Promise<ChartUi> => {
    const [{ ChartUi: Ui }, { equip }] = await rest;
    ui = new Ui(drawing, options, (made) => {
      (shell as { on: ChartUi }).on = made;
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
