// What it takes to write in a workbook whose cells are seen already.
import { whenIdle } from '../kit/dom.ts';
import type { Shell } from '../kit/shell.ts';
import { createWorkbook } from '../../sheets/create.ts';
import { isDrawn } from '../../sheets/input/selection.ts';
import type { Workbook } from '../../sheets/model.ts';
import { SHEETS_CONTROLS } from './controls/index.ts';
import { pivotHere, tableHere } from './here.ts';
import { MENU } from './menu.ts';
import { SHEETS_TOOLBARS } from './toolbars.ts';
import type { SheetsUi } from './ui.ts';

// What `prepareSheets` opens where nobody sees it. It is here because commands on sheets have what makes one anyway.
export const sample = (): Workbook => createWorkbook({ sheets: [{ name: 'Sheet1', rows: [['Sheet', 1]] }] });

const isThere = (ui: SheetsUi) => (when: string): boolean => {
  switch (when) {
    case 'table': return !ui.isReadOnly && tableHere(ui) !== undefined && pivotHere(ui) === undefined;
    case 'pivot': return !ui.isReadOnly && pivotHere(ui) !== undefined;
    case 'chart': return ui.chart !== undefined;
    case 'drawing': return isDrawn(ui.selection) && ui.chart === undefined;
    case 'numbers': return ui.summary !== undefined;
    default: return false;
  }
};

export function equip(shell: Shell<SheetsUi>, ui: SheetsUi): void {
  shell.equip({ standard: SHEETS_TOOLBARS, controls: SHEETS_CONTROLS, menu: MENU, isThere: isThere(ui), focus: () => { ui.focus(); }, label: 'Tools' });
  whenIdle(() => {
    void import('../../sheets/edit/index.ts');
    void import('./find.ts');
    void import('../kit/search.ts');
  });
}
