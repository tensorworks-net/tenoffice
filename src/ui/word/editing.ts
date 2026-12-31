// What it takes to write in a document whose pages are seen already.
import { whenIdle } from '../kit/dom.ts';
import type { Shell } from '../kit/shell.ts';
import { isDrawn } from '../../word/input/selection.ts';
import { WORD_CONTROLS } from './controls/index.ts';
import { MENU } from './menu.ts';
import { WORD_TOOLBARS } from './toolbars.ts';
import type { WordUi } from './ui.ts';

const isThere = (ui: WordUi) => (when: string): boolean => {
  switch (when) {
    case 'table': return ui.takesText && ui.cells !== undefined;
    case 'chart': return ui.chart !== undefined;
    case 'drawing': return isDrawn(ui.selection) && ui.chart === undefined;
    case 'tracking': return ui.tracks || ui.isReviewing;
    case 'merge': return ui.merging !== undefined;
    default: return false;
  }
};

export function equip(shell: Shell<WordUi>, ui: WordUi): void {
  shell.equip({ standard: WORD_TOOLBARS, controls: WORD_CONTROLS, menu: MENU, isThere: isThere(ui), focus: () => { ui.focus(); }, label: 'Tools' });
  whenIdle(() => { void import('./find.ts'); void import('../kit/search.ts'); });
}
