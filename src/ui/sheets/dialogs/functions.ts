// The functions that formulas can have, by what they are for or what somebody looks for.
import { editableText } from '../../../sheets/edit/enter.ts';
import { allFunctions, functionsLike, type FunctionInfo } from '../../../sheets/formula/metadata/index.ts';
import { h, onPress, setAttribute } from '../../kit/dom.ts';
import { openDialog } from '../../kit/form.ts';
import type { SheetsUi } from '../ui.ts';

const used = ['SUM', 'AVERAGE', 'IF', 'COUNT', 'MAX', 'MIN', 'XLOOKUP', 'SUMIFS', 'COUNTIFS', 'ROUND', 'TODAY', 'TEXTJOIN'];

export function functionsDialog(ui: SheetsUi): void {
  const { editing } = ui.input, start = editing ?? { text: ui.hasCells ? editableText(ui.document, ui.cells, ui.context) : '', from: 0, to: 0 }, all = [...allFunctions().values()].sort((a, b) => a.name.localeCompare(b.name));
  const categories = [...new Set(all.map(({ category }) => category))].sort(), kind = h('select', { class: 'to-field', 'aria-label': 'Kind' }, h('option', { value: '' }, 'Used most'), h('option', { value: '*' }, 'All'), ...categories.map((name) => h('option', { value: name }, name.charAt(0).toUpperCase() + name.slice(1))));
  const field = h('input', { class: 'to-field', type: 'text', placeholder: 'Search', 'aria-label': 'Search', 'data-first': true, autocomplete: 'off', spellcheck: 'false' }), list = h('div', { role: 'listbox', 'aria-label': 'Functions', style: { height: '230px', margin: '8px 0', overflow: 'auto', 'scrollbar-width': 'thin' } }), about = h('div', { style: { 'min-height': '62px', padding: '0 4px' } });
  let shown: readonly FunctionInfo[] = [], at = 0;
  const mark = (to: number): void => {
    at = to;
    for (const [i, row] of [...list.children].entries()) setAttribute(row, 'aria-selected', String(i === at));
    list.children[at]?.scrollIntoView({ block: 'nearest' });
    const info = shown[at];
    about.replaceChildren(...(info ? [h('div', {}, `${info.name}(${info.args.map(({ name, optional }) => (optional ? `[${name}]` : name)).join(', ')}${info.repeats ? ', …' : ''})`), h('div', { style: { opacity: '0.8' } }, info.text)] : []));
  };
  const show = (): void => {
    const typed = field.value.trim();
    shown = typed ? functionsLike(typed, ui.options.locale) : kind.value === '' ? used.flatMap((name) => all.find((one) => one.name === name) ?? []) : all.filter(({ category }) => kind.value === '*' || category === kind.value);
    list.replaceChildren(...shown.map(({ name, text }, i) => {
      const row = h('button', { class: 'to-item', type: 'button', role: 'option', tabindex: '-1' }, h('span', { style: { flex: 'none', width: '130px' } }, name), h('span', { style: { opacity: '0.75', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' } }, text));
      row.addEventListener('click', () => { mark(i); });
      row.addEventListener('dblclick', () => { put(); });
      return row;
    }));
    list.scrollTop = 0;
    mark(0);
  };
  const put = (): void => {
    const info = shown[at];
    dialog.close();
    if (!info) return;
    const isFormula = start.text.startsWith('=') && editing, text = isFormula ? start.text : '=', from = isFormula ? start.from : 1, to = isFormula ? start.to : 1;
    ui.input.write({ text: `${text.slice(0, from)}${info.name}(${info.args.length || info.repeats ? '' : ')'}${text.slice(to)}`, from: from + info.name.length + 1, to: from + info.name.length + 1 });
    ui.focus();
  };
  field.addEventListener('input', show);
  field.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') mark(Math.min(shown.length - 1, Math.max(0, at + (event.key === 'ArrowDown' ? 1 : -1))));
    else if (event.key === 'Enter') put();
    else return;
    event.preventDefault();
  });
  kind.addEventListener('change', () => { field.value = ''; show(); });
  const button = h('button', { class: 'to-do to-primary', type: 'button' }, 'Insert');
  onPress(button, put);
  const dialog = openDialog(ui.kit, 'Functions', h('div', { style: { padding: '6px' } }, h('div', { style: { display: 'grid', 'grid-template-columns': '1fr 150px', gap: '8px' } }, field, kind), list, about, h('div', { class: 'to-actions' }, button)), { width: 520 });
  show();
}
