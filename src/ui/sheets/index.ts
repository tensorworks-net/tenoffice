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
import type { Workbook } from '../../sheets/model.ts';
import { addStyles } from '../kit/styles.ts';
import { Shell } from '../kit/shell.ts';
import { SHEET_STYLES } from './styles.ts';
import type { SheetsOptions, SheetsUi } from './ui.ts';
import { SheetsView } from './view.ts';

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

// What is loaded once the cells are seen. `prepareSheets` has it fetched before that, for who expects that somebody opens a workbook soon.
const parts = () => Promise.all([import('./ui.ts'), import('./editing.ts'), import('../../sheets/formula/calculation.ts')]);
export const prepareSheets = async (): Promise<void> => { await parts(); };

export async function openSheets(host: HTMLElement, document: Workbook, options: SheetsOptions = {}): Promise<SheetsUi> {
  const [web, painters] = await Promise.all([options.fonts ?? computerFonts(), loadPainters(document)]), index = firstSheet(document);
  // The cells are seen while what it takes to write in them, and to calculate, is still on its way.
  const shell = new Shell<SheetsUi>(host, undefined as never, options, !options.readOnly);
  addStyles(shell.root, SHEET_STYLES);
  const view = new SheetsView(document, { web, painters, zoom: options.zoom ?? document.sheets[index]?.view?.zoom ?? 1, index });
  shell.main.prepend(view.element);
  view.below.append(shell.foot);
  view.start();
  try {
    const [{ SheetsUi: Ui }, { equip }, { Calculation }] = await parts(), calculation = new Calculation(document);
    const ui = new Ui(document, calculation, options, (made) => {
      (shell as { on: SheetsUi }).on = made;
      return { shell, view };
    });
    equip(shell, ui);
    shell.done();
    if (document.sheets.some(({ conditions }) => conditions?.length)) void import('../../sheets/layout/prepare.ts').then(({ loadConditions }) => loadConditions(document, calculation)).then(() => { view.refresh(); });
    return ui;
  } catch (error) {
    view.stop();
    shell.stop();
    throw error;
  }
}
