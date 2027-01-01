// A workbook to read and to write in, with toolbars, in an element of any page:
//
//   const ui = await openSheets(element, await read(data), { fonts: webFonts('/fonts/') });
//   ui.document;                          // as it is now, for `write`
//   ui.stop();
//
// The toolbars are data (`SHEETS_TOOLBARS`), and what is in them is found by its name in a list to which others can be added
// (`Control`), so an application can have its own, and whoever writes can put them together in another way.
import { loadPainters } from '../../core/drawing/paint/load.ts';
import type { WebFonts } from '../../core/fonts/web.ts';
import { loadConditions } from '../../sheets/layout/conditions/load.ts';
import type { Workbook } from '../../sheets/model.ts';
import { addStyles } from '../kit/styles.ts';
import { Shell } from '../kit/shell.ts';
import { SHEET_STYLES } from './styles.ts';
import { SHEETS_TOOLBARS } from './toolbars.ts';
import type { SheetsOptions, SheetsUi } from './ui.ts';
import { SheetsView } from './view.ts';

export type { Others, SelectionSign } from '../kit/together.ts';
export type { SheetPlace } from './together.ts';
export type { CellsCommand, SheetsOptions, SheetsUi } from './ui.ts';
export { SHEETS_TOOLBARS } from './toolbars.ts';
export type { Control, Entries, Item, Look, Option } from '../kit/control.ts';
export type { Bar, Toolbars } from '../kit/toolbars.ts';

const computerFonts = async (): Promise<WebFonts> => (await import('../text/computer-fonts.ts')).computerFonts();

// The one that was looked at when the file was saved, or else the first that is not hidden.
function firstSheet({ sheets, activeSheet = 0 }: Workbook): number {
  const isSeen = (index: number): boolean => (sheets[index]?.state ?? 'visible') === 'visible' && sheets[index] !== undefined;
  return isSeen(activeSheet) ? activeSheet : Math.max(0, sheets.findIndex((_, index) => isSeen(index)));
}

// What it takes to write in the cells, and to calculate.
const parts = () => Promise.all([import('./ui.ts'), import('./editing.ts')]);

// For who expects that somebody opens a workbook soon: what that takes is fetched. With an element in the page that nobody sees, one is opened
// and closed there as well, so that the next has its fonts, and is opened by a browser that has done all of it before.
export async function prepareSheets(host?: HTMLElement, { changes: _changes, ...options }: SheetsOptions = {}): Promise<void> {
  const [, { sample }] = await parts();
  if (host) (await openSheets(host, sample(), options)).stop();
}

export async function openSheets(host: HTMLElement, document: Workbook, options: SheetsOptions = {}): Promise<SheetsUi> {
  const rest = parts();                    // on its way while the cells are drawn
  rest.catch(() => {});                    // said below
  const editor = options.changes && (await rest)[0].editorFor(document, options);
  if (editor) document = editor.document;
  const [web, painters] = await Promise.all([options.fonts ?? computerFonts(), loadPainters(document)]), index = firstSheet(document);
  const shell = new Shell<SheetsUi>(host, undefined as never, options, SHEETS_TOOLBARS);
  addStyles(shell.root, SHEET_STYLES);
  const view = new SheetsView(document, { web, painters, zoom: options.zoom ?? document.sheets[index]?.view?.zoom ?? 1, index });
  shell.main.prepend(view.element);
  view.below.append(shell.foot);
  view.start();
  const equipped = (async (): Promise<SheetsUi> => {
    const [{ SheetsUi: Ui }, { equip }] = await rest;
    const ui = new Ui(document, options, (made) => {
      (shell as { on: SheetsUi }).on = made;
      return { shell, view };
    }, editor);
    equip(shell, ui);
    if (document.sheets.some(({ conditions }) => conditions?.length)) {
      await loadConditions(document, ui.calculation).catch(() => {});
      view.refresh();
    }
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
