// How the cells look that are selected, for those that are selected next.
import { copy } from '../../../sheets/edit/clip.ts';
import { paste } from '../../../sheets/edit/paste.ts';
import { setStyle } from '../../kit/dom.ts';
import type { SheetsUi } from '../ui.ts';

export function paintFormat(ui: SheetsUi): void {
  const clip = copy(ui.document, ui.cells, ui.context), { all } = ui.view;
  if (!clip) return;
  const ending = new AbortController(), { signal } = ending;
  setStyle(all, { cursor: 'copy' });
  all.addEventListener('mousemove', () => { setStyle(all, { cursor: 'copy' }); }, { signal });
  all.addEventListener('mouseup', () => {
    ending.abort();
    requestAnimationFrame(() => { ui.do((document, selection) => paste(document, selection, clip, { what: 'formats' }), 'formatCells'); });
  }, { signal });
  all.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    ending.abort();
    setStyle(all, { cursor: 'cell' });
  }, { signal, capture: true });
  ui.kit.say('Select the cells that are to look the same');
}
