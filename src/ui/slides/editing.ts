// What it takes to work on a presentation whose slides are seen already.
import { whenIdle } from '../kit/dom.ts';
import type { Shell } from '../kit/shell.ts';
import { isDrawn } from '../../slides/input/selection.ts';
import { SLIDES_CONTROLS } from './controls/index.ts';
import { MENU } from './menu.ts';
import { Notes } from './notes.ts';
import { SLIDES_TOOLBARS } from './toolbars.ts';
import type { SlidesUi } from './ui.ts';

const isThere = (ui: SlidesUi) => (when: string): boolean => {
  switch (when) {
    case 'table': return ui.cells !== undefined;
    case 'chart': return ui.chart !== undefined;
    case 'drawing': return isDrawn(ui.selection) && ui.drawn.length > 0 && ui.chart === undefined && ui.cells === undefined;
    case 'standing': return ui.standing !== undefined;
    default: return false;
  }
};

export function equip(shell: Shell<SlidesUi>, ui: SlidesUi): void {
  ui.notes = new Notes(ui);
  shell.equip({ standard: SLIDES_TOOLBARS, controls: SLIDES_CONTROLS, menu: MENU, isThere: isThere(ui), focus: () => { ui.focus(); }, label: 'Tools' });
  whenIdle(() => { void import('./find.ts'); void import('../kit/search.ts'); void import('./present.ts'); });
}
