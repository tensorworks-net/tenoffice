// The masters and their layouts, in the place of the slides: chosen in the list, and worked on as a slide is.
import type { Path } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import { addLayout, duplicateLayout, removeLayout, renameLayout, renameMaster, usesOf } from '../../slides/edit/design.ts';
import { h, onPress, setAttribute } from '../kit/dom.ts';
import { ask } from '../kit/form.ts';
import { pictureOfSheet } from './controls/pictures.ts';
import type { SlidesUi } from './ui.ts';

interface Masters { stop(): void }
const open = new WeakMap<SlidesUi, Masters>();

export function toggleMasters(ui: SlidesUi): void {
  const there = open.get(ui);
  if (there) { there.stop(); return; }
  const { document, slide } = ui, layout = slide?.layout, first = document.masterOrder[0];
  if (layout !== undefined && entryOf(document.layouts, layout)) choose(ui, 'layouts', layout);
  else if (first !== undefined) choose(ui, 'masters', first);
  else return;
  open.set(ui, listOf(ui));
}

const choose = (ui: SlidesUi, list: 'masters' | 'layouts', id: string): void => {
  ui.standing = { list, id };
  ui.input.select({ drawings: [] });
  ui.changed();
  ui.input.focus();
};

function listOf(ui: SlidesUi): Masters {
  const { all, element } = ui.view.list, own = h('div', { role: 'listbox', 'aria-label': 'Masters and layouts' });
  let shown: readonly unknown[] = [], rows: { readonly id: string; readonly element: HTMLElement }[] = [];
  const row = (list: 'masters' | 'layouts', id: string, name: string, width: number): HTMLElement => {
    const picture = pictureOfSheet(ui, [list, id] satisfies Path, width), tile = h('div', { class: 'to-thumb', role: 'option', 'aria-label': name, title: name }, h('i', {}), picture);
    onPress(tile, () => { choose(ui, list, id); }, 'touch');
    rows.push({ id: `${list} ${id}`, element: tile });
    return tile;
  };
  const show = (): void => {
    const { document: { masters, masterOrder, layouts, themes }, standing } = ui, now = [masters, masterOrder, layouts, themes, ui.view.environment];
    if (!standing) { stop(); return; }
    if (now.some((part, i) => part !== shown[i])) {
      shown = now;
      rows = [];
      const narrow = ui.view.isNarrow;
      own.replaceChildren(...masterOrder.flatMap((id) => {
        const master = entryOf(masters, id);
        return master ? [row('masters', id, master.name ?? 'Master', narrow ? 84 : 150), ...master.layouts.flatMap((layout) => { const one = entryOf(layouts, layout); return one ? row('layouts', layout, one.name ?? 'Layout', narrow ? 84 : 120) : []; })] : [];
      }));
    }
    for (const { id, element: tile } of rows) setAttribute(tile, 'aria-selected', id === `${standing.list} ${standing.id}` ? 'true' : undefined);
  };
  const stop = (): void => {
    ui.painting.delete(show);
    own.remove();
    all.hidden = false;
    open.delete(ui);
    ui.standing = undefined;
    ui.input.select({ drawings: [] });
    ui.changed();
  };
  all.hidden = true;
  element.append(own);
  ui.painting.add(show);
  show();
  own.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  return { stop };
}

const masterOf = (ui: SlidesUi): string | undefined => { const { standing, document } = ui; return standing?.list === 'masters' ? standing.id : standing && entryOf(document.layouts, standing.id)?.master; };

export function newLayout(ui: SlidesUi): void {
  const master = masterOf(ui), { standing } = ui;
  let made: string | undefined;
  if (master === undefined) return;
  ui.change((document) => { const edit = addLayout(document, undefined, master, standing?.list === 'layouts' ? { after: standing.id } : {}); made = edit.layout; return edit; });
  if (made !== undefined) choose(ui, 'layouts', made);
}

export function copyLayout(ui: SlidesUi): void {
  const { standing } = ui;
  let made: string | undefined;
  if (standing?.list !== 'layouts') return;
  ui.change((document) => { const edit = duplicateLayout(document, undefined, standing.id); made = edit.layout; return edit; });
  if (made !== undefined) choose(ui, 'layouts', made);
}

export async function rename(ui: SlidesUi): Promise<void> {
  const { standing, document } = ui;
  if (!standing) return;
  const { list, id } = standing, given = await ask(ui.kit, list === 'layouts' ? 'Rename layout' : 'Rename master', { width: 320, fields: { name: { kind: 'text', label: 'Name', value: ui.standingName } }, done: 'Rename', check: ({ name }) => (name.trim() ? undefined : 'It needs a name') });
  if (given) ui.change((now) => (list === 'layouts' ? renameLayout : renameMaster)(now, undefined, id, given.name.trim()));
}

export function removeStanding(ui: SlidesUi): void {
  const { standing, document } = ui, master = masterOf(ui);
  if (standing?.list !== 'layouts' || master === undefined) return;
  if (usesOf(document, { layout: standing.id })) { ui.kit.say('There are slides with this layout'); return; }
  const all = entryOf(document.masters, master)?.layouts ?? [], at = all.indexOf(standing.id), next = all[at + 1] ?? all[at - 1];
  if (next !== undefined) choose(ui, 'layouts', next);
  else choose(ui, 'masters', master);
  ui.change((now) => removeLayout(now, undefined, standing.id));
}
