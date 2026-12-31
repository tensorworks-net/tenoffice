// The layers of the page: which of them are seen, printed, and held still, and what is on them.
import { addLayer, pickedIn, removeLayer, setLayer, setShapeLayers, type Layer } from '../../../visio/edit/index.ts';
import { selectableOn } from '../../../visio/input/index.ts';
import { layersOf } from '../../../visio/layout/index.ts';
import { h, icon, onPress, setAttribute } from '../../kit/dom.ts';
import { ask } from '../../kit/form.ts';
import { dots, plus } from '../../kit/icons/base.ts';
import { lock } from '../../kit/icons/visio.ts';
import type { ChartUi } from '../ui.ts';

const EYE = 'M3 12c2.5-4.5 5.5-6.5 9-6.5s6.5 2 9 6.5c-2.5 4.5-5.5 6.5-9 6.5s-6.5-2-9-6.5M12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5';

export function showLayers(ui: ChartUi): void {
  ui.shell.side('layers', 'Layers', (refreshed) => {
    const element = h('div', {});
    let shown = '';
    const show = (): void => {
      const { layers, picked } = ui, on = new Set(picked.flatMap(({ view }) => layersOf(view))), now = JSON.stringify([layers, [...on], picked.length]);
      if (now === shown) return;
      shown = now;
      const add = h('button', { class: 'to-do', type: 'button' }, icon(plus, 16), 'Add a layer');
      add.addEventListener('click', () => { void name(ui); });
      element.replaceChildren(...(layers.length ? layers.map((layer) => row(ui, layer, picked.length > 0, on.has(layer.id))) : [h('p', { class: 'to-nothing' }, 'This page has no layers')]), ...(ui.isReadOnly ? [] : [h('div', { style: { padding: '10px 14px 16px' } }, add)]));
    };
    refreshed(show);
    show();
    return { element };
  });
}

function row(ui: ChartUi, layer: Layer, hasShapes: boolean, isOn: boolean): HTMLElement {
  const { id } = layer, change = (what: Parameters<typeof setLayer>[4]) => (): void => { ui.change((document, selection) => setLayer(document, selection, ui.path, id, what)); };
  const toggle = (label: string, path: string, on: boolean, act: () => void): HTMLElement => {
    const button = h('button', { class: 'to-b', type: 'button', 'aria-label': `${label} ${layer.name}`, title: label, 'aria-pressed': String(on), 'data-off': !on }, icon(path, 16));
    if (!ui.isReadOnly) onPress(button, act, 'touch');
    return button;
  };
  const more = h('button', { class: 'to-b', type: 'button', 'aria-label': `More for ${layer.name}` }, icon(dots, 16)), name = h('span', {}, layer.name);
  onPress(more, () => {
    const { left, bottom } = more.getBoundingClientRect();
    ui.shell.openMenu({ clientX: left, clientY: bottom } as MouseEvent, [
      { label: 'Printed', on: layer.print, run: change({ print: !layer.print }) }, { label: 'For what is new', off: layer.locked, on: layer.active, run: change({ active: !layer.active }) },
      { label: 'Snap to shapes', on: layer.snap, run: change({ snap: !layer.snap }) }, { label: 'Glue to shapes', on: layer.glue, run: change({ glue: !layer.glue }) }, '-',
      { label: 'Select what is on it', off: layer.locked, run: () => {
        ui.select({ shapes: selectableOn(ui.document, ui.path, id).map((path) => ({ path })) });
      } },
      { label: 'Layer color', run: () => colorOfLayer(ui, layer) },
      { label: 'Rename', run: () => rename(ui, layer) },
      { label: 'Delete layer', off: layer.locked, run: () => deleteLayer(ui, layer) },
    ]);
  });
  // With shapes selected each layer says whether they are on it
  const place = hasShapes && !ui.isReadOnly ? h('input', { type: 'checkbox', 'aria-label': `On ${layer.name}` }) : undefined;
  if (place) { place.disabled = layer.locked; place.checked = isOn; place.addEventListener('change', () => { ui.shapes((document, selection) => setShapeLayers(document, selection, [id], place.checked ? 'add' : 'remove')); ui.focus(); }); }
  const element = h('div', { class: 'to-layer' }, place ? h('label', {}, place, name) : name, toggle('Show', EYE, layer.visible, change({ visible: !layer.visible })), toggle('Lock', lock, layer.locked, change({ locked: !layer.locked })), !ui.isReadOnly && more);
  setAttribute(element, 'data-off', !layer.visible);
  return element;
}

// A new one, that whatever is selected is put on.
async function name(ui: ChartUi): Promise<void> {
  const given = await ask(ui.kit, 'Add a layer', { done: 'Add', fields: { name: { kind: 'text', label: 'Name' } }, check: ({ name: to }) => (to.trim() ? undefined : 'It needs a name') });
  if (!given) return;
  let id: string | undefined;
  ui.change((document, selection) => { const made = addLayer(document, selection, ui.path, { name: given.name.trim() }); ({ id } = made); return made; });
  if (id !== undefined && pickedIn(ui.document, { shapes: ui.picked.map(({ path }) => ({ path })) }).length) ui.shapes((document, selection) => setShapeLayers(document, selection, [id!], 'add'));
}
async function rename(ui: ChartUi, { id, name: now }: Layer): Promise<void> {
  const given = await ask(ui.kit, 'Rename the layer', { done: 'Rename', fields: { name: { kind: 'text', label: 'Name', value: now } }, check: ({ name: to }) => (to.trim() ? undefined : 'It needs a name') });
  if (given) ui.change((document, selection) => setLayer(document, selection, ui.path, id, { name: given.name.trim() }));
}

async function colorOfLayer(ui: ChartUi, { id, color, transparency = 0 }: Layer): Promise<void> {
  const { palette } = ui, percent = Number((transparency * 100).toFixed(6));
  const given = await ask(ui.kit, 'Layer color', { done: 'Apply', fields: {
    color: { kind: 'color', label: 'Color', palette, none: 'Original shape colors', value: color ? { rgb: color.slice(1) } : null },
    transparency: { kind: 'number', label: 'Transparency', unit: '%', min: 0, max: 100, value: percent },
  } });
  if (!given) return;
  const next = given.color && palette.css(given.color), changed = next?.toLowerCase() !== color?.toLowerCase();
  // Leave an existing palette index, theme or formula intact when only
  // the transparency has changed.
  ui.change((document, selection) => setLayer(document, selection, ui.path, id, {
    ...(changed && { color: next }), ...(given.transparency !== undefined && given.transparency !== percent && { transparency: given.transparency / 100 }),
  }));
}

async function deleteLayer(ui: ChartUi, { id, name }: Layer): Promise<void> {
  const given = await ask(ui.kit, `Delete layer “${name}”?`, { done: 'Delete layer', fields: {
    shapes: { kind: 'check', label: 'Also delete shapes assigned only to this layer' },
  } });
  if (!given) return;
  ui.do((document, selection) => removeLayer(document, given.shapes ? { shapes: [] } : selection, ui.path, id, given.shapes));
}
