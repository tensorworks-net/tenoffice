// What is behind the three dots, and the menus of what was clicked with the other button: a shape, a text, the page.
import type { Entries, Item } from '../kit/control.ts';
import * as base from '../kit/icons/base.ts';
import { clipboard } from '../text/clipboard.ts';
import { ownActions } from './controls/diagram.ts';
import type { ChartUi } from './ui.ts';

const OF_SKETCH: Entries<ChartUi> = ['picture', 'import', '-', 'grid', 'canvas', '-', 'download', 'print', '-', 'find', 'shortcuts'];
const OF_CHART: Entries<ChartUi> = ['insert', 'arrange-more', 'design', 'beside', '-', 'grid', '-', 'download', 'print', '-', 'find', 'shortcuts'];
export const menuOn = ({ isSketch }: ChartUi): Entries<ChartUi> => (isSketch ? OF_SKETCH : OF_CHART);

const edits = (ui: ChartUi): readonly Item<ChartUi>[] => {
  const edit = (label: string, icon: string, command: 'cut' | 'copy' | 'paste'): Item<ChartUi> => ({ label, icon, run: async () => { await clipboard(ui, command); } });
  return [...(ui.isReadOnly ? [] : [edit('Cut', base.cut, 'cut')]), edit('Copy', base.copy, 'copy'), ...(ui.isReadOnly ? [] : [edit('Paste', base.paste, 'paste')])];
};

export function menuAt(ui: ChartUi): Entries<ChartUi> {
  if (ui.isReadOnly) return ['zoom-in', 'zoom-out', '-', 'download', 'print'];
  const both = edits(ui);
  if (ui.isWriting) return [...both, '-', 'text-size', 'color', 'align'];
  if (!ui.picked.length) return [both[2]!, 'select-all', '-', 'grid', 'canvas', 'page-setup', '-', 'find'];
  return [...both, '-', 'duplicate', 'delete', '-', ...(ui.isSketch ? [] : ui.lines.length ? ['connectors' as const] : ['containers' as const]), ...(ui.picked.length > ui.lines.length ? ['change-shape', 'change-outline'] : []), ...(ownActions(ui).length ? ['options'] : []), 'order', 'turn', ...(ui.picked.length > 1 ? ['group'] : []), ...(ui.picked.some(({ shape }) => shape.type === 'group') ? ['ungroup'] : []), '-', 'copy-style', 'link', 'data-panel', 'position', 'lock', 'keep-shape'];
}
