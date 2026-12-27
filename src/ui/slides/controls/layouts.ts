// The layouts that a slide can have, as they look, under the names of their masters if there are several.
import { entryOf } from '../../../core/entries.ts';
import { h } from '../../kit/dom.ts';
import type { SlidesUi } from '../ui.ts';
import { gallery, pictureOfSheet, pictureTile } from './pictures.ts';

export function layoutPanel(ui: SlidesUi, pick: (layout: string) => void, now?: string): Node {
  const { masters, masterOrder, layouts, themes } = ui.document;
  return h('div', {}, ...masterOrder.flatMap((id) => {
    const master = entryOf(masters, id);
    if (!master) return [];
    const tiles = master.layouts.flatMap((layout) => { const one = entryOf(layouts, layout); return one ? pictureTile(one.name ?? 'Layout', pictureOfSheet(ui, ['layouts', layout], 100), () => { pick(layout); }, { on: layout === now }) : []; });
    return [...(masterOrder.length > 1 ? [h('div', { class: 'to-heading' }, master.name ?? entryOf(themes, master.theme)?.name ?? 'Master')] : []), gallery(3, tiles)];
  }));
}
