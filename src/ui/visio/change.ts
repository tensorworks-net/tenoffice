// Another shape in place of those that are selected, out of the libraries that most charts are made of; and shapes of one's own as
// ready ones, kept with the drawing.
import { makeMaster, replaceShapes, type OtherShape } from '../../visio/edit/index.ts';
import type { Master, VisioDocument } from '../../visio/model.ts';
import { STENCILS } from '../../visio/stencils/index.ts';
import { plainText } from '../../core/text/text.ts';
import type { Entries } from '../kit/control.ts';
import { h, onPress } from '../kit/dom.ts';
import { ask } from '../kit/form.ts';
import * as icons from '../kit/icons/visio.ts';
import { mastersOf, picture } from './sides/shapes.ts';
import type { ChartUi } from './ui.ts';

const OFFERED = ['basic', 'flowchart'];    // which libraries

const change = (ui: ChartUi, by: OtherShape): void => { ui.shapes((document, selection) => replaceShapes(document, selection, by)); ui.focus(); };

export const outlineEntries = (): Entries<ChartUi> => ([['rect', 'Rectangle', icons.rectangle], ['ellipse', 'Ellipse', icons.ellipse], ['diamond', 'Diamond', icons.diamond]] as const)
  .map(([outline, label, icon]) => ({ label, icon, run: (ui) => { change(ui, { outline, ...(ui.presets && { presets: ui.presets }) }); } }));

export async function shapePanel(ui: ChartUi, close: () => void): Promise<HTMLElement> {
  const { document } = ui, own = mastersOf(document), found = await Promise.all(STENCILS.filter(({ id }) => OFFERED.includes(id)).map((stencil) => stencil.load()));
  const tile = (from: VisioDocument, master: Master): HTMLElement => {
    const canvas = h('canvas', {}), name = master.name ?? '', element = h('button', { class: 'to-other', type: 'button', role: 'menuitem', 'aria-label': name, title: name }, canvas);
    picture(ui, canvas, from, master);
    onPress(element, () => { close(); change(ui, { master: master.id, ...(from !== document && { in: from }) }); }, 'touch');
    return element;
  };
  // What the drawing has from these libraries is there once
  const names = new Set(found.flatMap(({ masters }) => masters.map(({ name }) => name))), extra = own.filter(({ name }) => !names.has(name));
  return h('div', { class: 'to-otherwise' }, ...(extra.length ? [h('div', {}, ...extra.map((master) => tile(document, master)))] : []), ...found.map((from) => h('div', {}, ...mastersOf(from).map((master) => tile(from, master)))));
}

export async function keepShape(ui: ChartUi): Promise<void> {
  const [first] = ui.picked, text = first?.view.text ? plainText(first.view.text).trim().split('\n')[0]!.slice(0, 60) : '';
  const given = await ask(ui.kit, 'Add to shapes', { fields: { name: { kind: 'text', label: 'Name', value: text || 'Shape' } }, done: 'Add' });
  if (!given) return;
  ui.shapes((document, selection) => makeMaster(document, selection, { name: given.name.trim() || 'Shape' }));
  (await import('./sides/shapes.ts')).showShapes(ui, 'drawing');
}
