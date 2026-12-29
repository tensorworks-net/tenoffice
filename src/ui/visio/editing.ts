// What it takes to work on a drawing whose page is seen already.
import { loadPresets } from '../../core/drawing/geometry/presets.ts';
import { whenIdle } from '../kit/dom.ts';
import type { Shell } from '../kit/shell.ts';
import { CHART_CONTROLS } from './controls/index.ts';
import { menuOn } from './menu.ts';
import { PageTabs } from './tabs.ts';
import { VISIO_TOOLBARS } from './toolbars.ts';
import type { ChartUi } from './ui.ts';

const isThere = (ui: ChartUi) => (when: string): boolean => when === 'pages' && !ui.isSketch;

export function equip(shell: Shell<ChartUi>, ui: ChartUi): void {
  ui.tabs = new PageTabs(ui, shell.signal);
  shell.main.append(ui.tabs.element);
  ui.tabs.show();
  shell.equip({ standard: VISIO_TOOLBARS, controls: CHART_CONTROLS, menu: () => menuOn(ui), isThere: isThere(ui), focus: () => { ui.focus(); }, label: 'Tools' });
  void loadPresets().then((presets) => { ui.presets = presets; }, () => {});
  whenIdle(() => { void import('../../visio/input/clipboard.ts'); void import('../kit/search.ts'); });
}
