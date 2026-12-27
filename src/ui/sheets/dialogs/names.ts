// The names of cells and formulas, to be added, changed and removed.
import { addName, changeName, nameFormula, nameProblem, removeName } from '../../../sheets/edit/names.ts';
import { areaName, areaOf } from '../../../sheets/refs.ts';
import { h, icon, onPress } from '../../kit/dom.ts';
import { ask, openDialog } from '../../kit/form.ts';
import { edit, trash } from '../../kit/icons/base.ts';
import { placeNamed } from '../names.ts';
import type { SheetsUi } from '../ui.ts';

export const NAME_PROBLEMS = { empty: 'It has to have a name', invalid: 'A name begins with a letter and has no spaces', place: 'Cells are called like that already', taken: 'There is something else with that name' } as const;

export function namesDialog(ui: SheetsUi): void {
  const list = h('div', { style: { 'max-height': '50vh', overflow: 'auto' } }), small = (label: string, path: string, run: () => void): HTMLElement => {
    const button = h('button', { class: 'to-b', type: 'button', 'aria-label': label, title: label }, icon(path, 16));
    onPress(button, run);
    return button;
  };
  const show = (): void => {
    const all = ui.document.names.flatMap((name, item) => (name.hidden || name.macro ? [] : [{ ...name, item }]));
    list.replaceChildren(...all.map(({ name, formula, item }) => {
      const go = h('button', { class: 'to-item', type: 'button', style: { flex: '1', 'min-width': '0' } }, h('span', {}, name), h('kbd', {}, formula));
      onPress(go, () => { const place = placeNamed(ui.document, ui.index, name); dialog.close(); if (place) ui.goTo(place.sheet, place.ranges); });
      return h('div', { style: { display: 'flex', 'align-items': 'center' } }, go, small('Change', edit, () => { dialog.close(); void change(ui, item); }), small('Remove', trash, () => { ui.do((document, selection) => removeName(document, selection, item)); show(); }));
    }), ...(all.length ? [] : [h('p', { style: { margin: '2px', opacity: '0.8' } }, 'No names yet')]));
  };
  show();
  const add = h('button', { class: 'to-do', type: 'button' }, 'Add a name');
  onPress(add, () => { dialog.close(); void change(ui); });
  const dialog = openDialog(ui.kit, 'Named ranges', h('div', { style: { padding: '6px' } }, list, h('div', { class: 'to-actions', style: { 'margin-top': '10px' } }, add)), { width: 460 });
}

async function change(ui: SheetsUi, item?: number): Promise<void> {
  const old = item === undefined ? undefined : ui.document.names[item], { ranges: [range] } = ui.selected;
  const given = await ask(ui.kit, 'Name', {
    fields: { name: { kind: 'text', label: 'Name', value: old?.name ?? '' }, formula: { kind: 'text', label: 'Cells or formula', value: item === undefined ? `=${range ? areaName(areaOf(range, true, { sheet: ui.sheet.name })) : ''}` : nameFormula(ui.document, ui.cells, item) }, comment: { kind: 'text', label: 'Remark', value: old?.comment ?? '' } },
    done: old ? 'Change' : 'Add',
    check: ({ name, formula }) => {
      const problem = name === old?.name ? undefined : nameProblem(ui.document, name, { ...(old?.sheet !== undefined && { scope: old.sheet }), ...(old && { except: old.name }) });
      return problem ? NAME_PROBLEMS[problem] : formula.replace(/^=/, '').trim() ? undefined : 'Say which cells it is for';
    },
  });
  if (given) {
    const { name, formula, comment } = given;
    ui.do((document, selection) => (item === undefined ? addName(document, selection, { name, formula, ...(comment && { comment }) }, ui.context) : changeName(document, selection, item, { name, formula, comment }, ui.context)));
  }
  namesDialog(ui);
}
