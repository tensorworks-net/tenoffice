// What somebody has noted about a shape: cost, owner, serial number. Each has a kind, by which it is asked for.
import { dataOf, removeDatum, setDatum, type DatumChange, type ShapeDatum } from '../../../visio/edit/index.ts';
import { dateOf, dayOf } from '../../../visio/formula/dates.ts';
import { h, icon, onPress } from '../../kit/dom.ts';
import { ask } from '../../kit/form.ts';
import { dots, plus } from '../../kit/icons/base.ts';
import type { ChartUi } from '../ui.ts';

const KINDS: readonly (readonly [ShapeDatum['type'], string])[] = [['text', 'Text'], ['number', 'Number'], ['currency', 'Amount of money'], ['date', 'Date'], ['duration', 'Duration in days'], ['boolean', 'Yes or no'], ['list', 'One of a list'], ['openList', 'One of a list, or another']];
const pad = (number: number): string => String(number).padStart(2, '0');
const dayText = (days: number | string): string => { if (typeof days !== 'number' || !days) return ''; const date = dateOf(days); return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`; };
const daysFrom = (text: string): number => { const [year = 0, month = 1, day = 1] = text.split('-').map(Number); return year ? dayOf(year, month, day) : 0; };
const choicesOf = ({ format = '' }: ShapeDatum): string[] => format.split(';').map((one) => one.trim()).filter(Boolean);

export function showData(ui: ChartUi): void {
  ui.shell.side('data', 'Shape data', (refreshed) => {
    const element = h('div', { class: 'to-data' });
    let shown = '';
    const show = (): void => {
      const { picked } = ui, [first] = picked, data = first ? dataOf(first.view).filter(({ key, hidden }) => !hidden && picked.every(({ view }) => view.hasRow('Property', key))) : [];
      const now = JSON.stringify([picked.map(({ path }) => path), data]);
      if (now === shown || (element.contains(element.ownerDocument.activeElement) && shown && JSON.parse(shown)[0].join() === picked.map(({ path }) => path).join() && JSON.parse(shown)[1].length === data.length)) return;
      shown = now;
      const add = h('button', { class: 'to-do', type: 'button' }, icon(plus, 16), 'Add a field');
      add.addEventListener('click', () => { void define(ui); });
      element.replaceChildren(...(first ? [...(data.length ? [h('div', { class: 'to-form' }, ...data.map((one) => row(ui, one)))] : [h('p', { class: 'to-nothing' }, 'Nothing is noted about this shape')]), ...(ui.isReadOnly ? [] : [h('div', { style: { padding: '4px 14px 16px' } }, add)])] : [h('p', { class: 'to-nothing' }, 'Choose a shape')]));
    };
    refreshed(show);
    show();
    return { element };
  });
}

function row(ui: ChartUi, datum: ShapeDatum): HTMLElement {
  const { key, label, value, type } = datum, put = (to: string | number): void => { if (to !== value) ui.shapes((document, selection) => setDatum(document, selection, key, { value: to })); };
  const more = h('button', { class: 'to-b', type: 'button', 'aria-label': `More for ${label}` }, icon(dots, 16));
  onPress(more, () => {
    const { left, bottom } = more.getBoundingClientRect();
    ui.shell.openMenu({ clientX: left, clientY: bottom } as MouseEvent, [{ label: 'Change the field', run: () => define(ui, datum) }, { label: 'Remove', run: () => { ui.shapes((document, selection) => removeDatum(document, selection, key)); } }]);
  });
  const head = h('span', { class: 'to-named' }, label, !ui.isReadOnly && more), off = ui.isReadOnly;
  if (type === 'boolean') {
    const box = h('input', { type: 'checkbox', disabled: off });
    box.checked = value === 1 || value === 'TRUE';
    box.addEventListener('change', () => { put(box.checked ? 1 : 0); });
    return h('div', { class: 'to-named' }, h('label', { class: 'to-tick', style: { flex: '1' } }, box, label), !off && more);
  }
  if (type === 'list') {
    const choices = choicesOf(datum), select = h('select', { class: 'to-field', disabled: off }, ...(choices.includes(String(value)) ? choices : ['', ...choices]).map((one) => h('option', { value: one, selected: one === String(value) }, one)));
    select.addEventListener('change', () => { put(select.value); });
    return h('label', {}, head, select);
  }
  const isNumber = type === 'number' || type === 'currency' || type === 'duration', id = `to-list-${key}`, field = h('input', { class: 'to-field', type: type === 'date' ? 'date' : 'text', value: type === 'date' ? dayText(value) : String(value), readonly: off, autocomplete: 'off', ...(isNumber && { inputmode: 'decimal' }), ...(type === 'openList' && { list: id }) });
  field.addEventListener('change', () => {
    const number = Number(field.value.replace(',', '.'));
    put(type === 'date' ? daysFrom(field.value) : isNumber && field.value.trim() && Number.isFinite(number) ? number : field.value);
  });
  field.addEventListener('keydown', (event) => { event.stopPropagation(); if (event.key === 'Enter') field.blur(); });
  return h('label', {}, head, field, type === 'openList' && h('datalist', { id }, ...choicesOf(datum).map((one) => h('option', { value: one }))));
}

const keyFrom = (label: string, taken: ReadonlySet<string>): string => {
  const plain = label.replace(/[^\p{L}\p{N}_]+/gu, '_').replace(/^(?=\d)|^$/, '_');
  let key = plain;
  for (let i = 2; taken.has(key); i++) key = `${plain}_${i}`;
  return key;
};

// A new one, for all shapes that are selected, or another kind or name for one that there is.
async function define(ui: ChartUi, datum?: ShapeDatum): Promise<void> {
  const isList = (type: string): boolean => type === 'list' || type === 'openList', given = await ask(ui.kit, datum ? 'Change the field' : 'Add a field', {
    done: datum ? 'Change' : 'Add', fields: {
      label: { kind: 'text', label: 'Name', value: datum?.label ?? '' }, type: { kind: 'choice', label: 'Kind', value: datum?.type ?? 'text', options: KINDS }, format: { kind: 'text', label: 'Choices, for a list', hint: 'New; Used; Broken', value: datum && isList(datum.type) ? datum.format ?? '' : '' },
    }, check: ({ label, type, format }) => (!label.trim() ? 'It needs a name' : isList(type) && !format.trim() ? 'A list needs something to choose from' : undefined),
  });
  if (!given) return;
  const label = given.label.trim(), type = given.type as ShapeDatum['type'], change: DatumChange = { label, type, ...((isList(type) || (datum && isList(datum.type))) && { format: isList(type) ? given.format : '' }), ...(!datum && { value: type === 'text' || isList(type) ? '' : 0 }) };
  const key = datum?.key ?? keyFrom(label, new Set(ui.picked.flatMap(({ view }) => view.rows('Property'))));
  ui.shapes((document, selection) => setDatum(document, selection, key, change));
}
