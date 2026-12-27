// Lists: texts taken apart into columns, rows that are there twice, and sums for each group.
import { removeDuplicates, splitText, textToColumns } from '../../../sheets/edit/lists.ts';
import { textOfCell } from '../../../sheets/edit/enter.ts';
import { addSubtotals, removeSubtotals, type SubtotalFunction } from '../../../sheets/edit/outline.ts';
import { h } from '../../kit/dom.ts';
import { ask } from '../../kit/form.ts';
import type { SheetsUi } from '../ui.ts';
import { columnsOf } from './sort.ts';

export async function splitDialog(ui: SheetsUi): Promise<void> {
  const { sheet, document, selected: { ranges: [range] } } = ui, texts = range ? Array.from({ length: 200 }, (_, i) => range.top + i).filter((row) => row <= range.bottom).flatMap((row) => { const cell = sheet.grid.cell(row, range.left); return cell ? [textOfCell(document, cell)] : []; }).filter(Boolean).slice(0, 4) : [];
  if (!texts.length) { ui.kit.say('Select the cells with the texts first'); return; }
  const signs = [[',', 'Comma'], [';', 'Semicolon'], ['\t', 'Tab'], [' ', 'Space'], ['|', 'Bar']] as const, guess = signs.toSorted(([a], [b]) => count(b) - count(a))[0]![0];
  function count(sign: string): number { return texts.reduce((sum, text) => sum + text.split(sign).length - 1, 0) * (sign === ' ' ? 0.5 : 1); }
  const seen = h('div', { style: { 'grid-column': '1 / -1', overflow: 'auto', padding: '6px 8px', 'border-radius': '6px', background: '#ffffff1a' } });
  const howOf = ({ sign, other, together }: { readonly sign: string; readonly other: string; readonly together: boolean }) => ({ delimiters: [other || sign], together });
  const show = (values: Parameters<typeof howOf>[0]): void => { seen.replaceChildren(h('table', { style: { 'border-spacing': '14px 2px', margin: '0 -14px', 'white-space': 'nowrap' } }, ...texts.map((text) => h('tr', {}, ...splitText(text, howOf(values)).map((part) => h('td', {}, part)))))); };
  show({ sign: guess, other: '', together: false });
  const given = await ask(ui.kit, 'Text to columns', { fields: { sign: { kind: 'choice', label: 'Take apart at each', options: signs, value: guess, half: true }, other: { kind: 'text', label: 'or at', half: true }, together: { kind: 'check', label: 'Several in a row are one' } }, changed: show, more: seen, done: 'Take apart' });
  if (given) ui.do((now, selection) => textToColumns(now, selection, { ...howOf(given), ...ui.context }));
}

export async function duplicatesDialog(ui: SheetsUi): Promise<void> {
  const { header, options } = columnsOf(ui), names = options.slice(0, 40), given = await ask(ui.kit, 'Remove duplicates', { fields: {
    ...Object.fromEntries(names.map(([column, name]) => [`c${column}`, { kind: 'check', label: name, value: true, half: true } as const])), header: { kind: 'check', label: 'The first row has headings', value: header },
  }, done: 'Remove' });
  if (!given) return;
  const chosen = new Map(Object.entries(given)), columns = names.flatMap(([column]) => (chosen.get(`c${column}`) ? [Number(column)] : []));
  let removed = 0;
  ui.do((document, selection) => { const edit = removeDuplicates(document, selection, { ...ui.context, ...(columns.length < options.length && { columns }), header: chosen.get('header') === true }); ({ removed } = edit); return edit; });
  ui.kit.say(removed ? `${removed.toLocaleString()} ${removed === 1 ? 'row' : 'rows'} removed` : 'There are no duplicates');
}

export async function subtotalsDialog(ui: SheetsUi): Promise<void> {
  const { options } = columnsOf(ui), names = options.slice(0, 40), last = names.at(-1)?.[0], given = await ask(ui.kit, 'Subtotals', { fields: {
    by: { kind: 'choice', label: 'For each', options: names, half: true }, function: { kind: 'choice', label: 'The', options: [['sum', 'Sum'], ['average', 'Average'], ['count', 'Count'], ['max', 'Largest'], ['min', 'Smallest'], ['none', 'None: remove them']], half: true },
    ...Object.fromEntries(names.map(([column, name]) => [`c${column}`, { kind: 'check', label: name, value: column === last, half: true } as const])),
  } });
  if (!given) return;
  const chosen = new Map(Object.entries(given)), columns = names.flatMap(([column]) => (chosen.get(`c${column}`) ? [Number(column)] : [])), how = chosen.get('function') as SubtotalFunction | 'none';
  const isDone = ui.do((document, selection) => (how === 'none' ? removeSubtotals(document, selection) : addSubtotals(document, selection, { ...ui.context, by: Number(chosen.get('by')), columns, function: how })));
  if (!isDone) ui.kit.say('This cannot be done here');
}
