// What the button in the heading of a filtered list opens: sorting by its column, and which of its values are shown.
import { filterChoices, filterColumn, type FilterChoices } from '../../sheets/edit/filter.ts';
import { cellRange, select } from '../../sheets/edit/selection.ts';
import { sortByColumn } from '../../sheets/edit/sort.ts';
import type { SheetHit } from '../../sheets/layout/hit.ts';
import type { FilterColumn } from '../../sheets/model.ts';
import { menuOf } from '../kit/content.ts';
import type { Entries } from '../kit/control.ts';
import { h, onPress } from '../kit/dom.ts';
import { ask } from '../kit/form.ts';
import { filter, filterOff, palette, sortDown, sortUp } from '../kit/icons/sheet.ts';
import { below } from './places.ts';
import type { SheetsUi } from './ui.ts';

const COMPARED = [['equal', 'Is'], ['notEqual', 'Is not'], ['greaterThan', 'Is more than'], ['greaterThanOrEqual', 'Is at least'], ['lessThan', 'Is less than'], ['lessThanOrEqual', 'Is at most'], ['contains', 'Contains'], ['notContains', 'Does not contain'], ['begins', 'Begins with'], ['ends', 'Ends with']] as const;
type Compared = typeof COMPARED[number][0];
const DAYS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['thisWeek', 'This week'], ['lastWeek', 'Last week'], ['thisMonth', 'This month'], ['lastMonth', 'Last month'], ['thisYear', 'This year'], ['lastYear', 'Last year']] as const;

// A condition as files keep it: what a text contains is said with stars around it.
export function conditionOf(how: Compared, value: string): { readonly operator: 'equal' | 'notEqual' | 'greaterThan' | 'greaterThanOrEqual' | 'lessThan' | 'lessThanOrEqual'; readonly value: string } {
  const plain = value.replace(/[*?~]/g, '~$&');
  switch (how) {
    case 'contains': return { operator: 'equal', value: `*${plain}*` };
    case 'notContains': return { operator: 'notEqual', value: `*${plain}*` };
    case 'begins': return { operator: 'equal', value: `${plain}*` };
    case 'ends': return { operator: 'equal', value: `*${plain}` };
    default: return { operator: how, value };
  }
}

interface Row { readonly key: string; readonly label: string; readonly count: number; readonly chosen: boolean }
const two = (value: number): string => String(value).padStart(2, '0');

function rowsOf({ texts, dates, blanks }: FilterChoices): Row[] {
  return [
    ...dates.map(({ year, month, day, count, chosen }) => ({ key: `d${year}-${month}-${day}`, label: `${year}-${two(month)}-${two(day)}`, count, chosen })),
    ...texts.map(({ text, count, chosen }) => ({ key: `t${text}`, label: text, count, chosen })), ...(blanks.count ? [{ key: 'b', label: '(Empty)', count: blanks.count, chosen: blanks.chosen }] : []),
  ];
}
function criteriaOf({ texts, dates }: FilterChoices, isChosen: (key: string) => boolean): FilterColumn {
  return {
    type: 'values', values: texts.filter(({ text }) => isChosen(`t${text}`)).map(({ text }) => text), ...(isChosen('b') && { blanks: true }),
    ...(dates.length && { dates: dates.filter(({ year, month, day }) => isChosen(`d${year}-${month}-${day}`)).map(({ year, month, day }) => ({ group: 'day', year, month, day })) }),
  };
}

export function openFilter(ui: SheetsUi, { row, column }: Pick<Extract<SheetHit, { type: 'filter' }>, 'row' | 'column'>): void {
  const at = select(ui.index, cellRange({ row, column })), choices = filterChoices(ui.document, at, column, ui.context);
  if (!choices) return;
  const apply = (criteria: FilterColumn | undefined): void => {
    ui.kit.closeAll(true);
    ui.do((document, selection) => ({ ops: filterColumn(document, at, column, criteria, ui.context).ops, selection }), 'autoFilter');
  };
  const sort = (isDown: boolean) => () => { ui.do((document, selection) => ({ ops: sortByColumn(document, select(at.path[1] as number, cellRange({ row: row + 1, column })), isDown, ui.context).ops, selection }), 'sort'); };
  const colors = [...choices.fills.filter((fill) => fill !== undefined).map((color) => ({ color, isCell: true })), ...(choices.fonts.length > 1 ? choices.fonts.filter((font) => font !== undefined).map((color) => ({ color, isCell: false })) : [])];
  const entries: Entries<SheetsUi> = [
    { label: 'Sort up', icon: sortUp, note: choices.kind === 'number' ? '1 → 9' : choices.kind === 'date' ? 'Old → new' : 'A → Z', run: sort(false) }, { label: 'Sort down', icon: sortDown, note: choices.kind === 'number' ? '9 → 1' : choices.kind === 'date' ? 'New → old' : 'Z → A', run: sort(true) }, '-',
    colors.length > 0 && { label: 'By color', icon: palette, menu: colors.map(({ color, isCell }) => ({ node: () => {
      const swatch = h('button', { class: 'to-item', type: 'button', role: 'menuitem' }, h('i', { style: { height: '16px', 'border-radius': '3px', background: `#${color}` } }), h('span', {}, isCell ? 'Cell color' : 'Text color'));
      onPress(swatch, () => { apply({ type: 'color', format: isCell ? { fill: { type: 'pattern', pattern: 'solid', color: { rgb: color } } } : { font: { color: { rgb: color } } }, ...(!isCell && { cellColor: false }) }); });
      return swatch;
    } })) },
    choices.kind === 'date' && { label: 'By time', icon: filter, menu: DAYS.map(([kind, label]) => ({ label, run: () => { apply({ type: 'dynamic', kind }); } })) },
    {
      label: 'By condition', icon: filter, menu: [
        { label: 'Values that…', run: async () => {
          const given = await ask(ui.kit, 'Show rows where the value', { fields: { how: { kind: 'choice', label: 'It', options: COMPARED, value: choices.kind === 'text' ? 'contains' : 'greaterThan', half: true }, value: { kind: 'text', label: 'Value', half: true }, how2: { kind: 'choice', label: 'and it', options: [['', ''], ...COMPARED], half: true }, value2: { kind: 'text', label: 'Value', half: true } } });
          if (given) apply({ type: 'custom', and: true, conditions: [conditionOf(given.how as Compared, given.value), ...(given.how2 ? [conditionOf(given.how2 as Compared, given.value2)] : [])] });
        } },
        ...(choices.kind === 'number' ? [
          { label: 'Top 10', run: () => { apply({ type: 'top', count: 10 }); } }, { label: 'Bottom 10', run: () => { apply({ type: 'top', count: 10, bottom: true }); } },
          { label: 'Above average', run: () => { apply({ type: 'dynamic', kind: 'aboveAverage' }); } }, { label: 'Below average', run: () => { apply({ type: 'dynamic', kind: 'belowAverage' }); } },
        ] : []),
      ],
    },
    { label: 'Show all', icon: filterOff, run: () => { apply(undefined); } },
  ];
  ui.kit.open({ anchor: below(ui, row, column), content: h('div', {}, menuOf(ui.shell, entries), values(choices, apply)), label: 'Filter', width: 250 });
}

const SHOWN = 500;                         // rows of the list at once: whoever looks for more writes what

function values(choices: FilterChoices, apply: (criteria: FilterColumn | undefined) => void): Node {
  const rows = rowsOf(choices), chosen = new Set(rows.filter((row) => row.chosen).map(({ key }) => key)), list = h('div', { class: 'to-checks' });
  const field = h('input', { class: 'to-field', type: 'text', placeholder: 'Search', 'aria-label': 'Search', 'data-first': true, autocomplete: 'off', spellcheck: 'false' });
  const all = h('input', { type: 'checkbox' });
  let seen = rows;
  const tick = (box: HTMLInputElement, label: string, count: number | undefined, change: (on: boolean) => void): HTMLElement => {
    box.addEventListener('change', () => { change(box.checked); });
    return h('label', {}, box, h('span', { style: { flex: '1', overflow: 'hidden', 'text-overflow': 'ellipsis' } }, label), count !== undefined && h('span', { style: { opacity: '0.7', 'font-size': '12px' } }, count.toLocaleString()));
  };
  const show = (): void => {
    all.checked = seen.length > 0 && seen.every(({ key }) => chosen.has(key));
    all.indeterminate = !all.checked && seen.some(({ key }) => chosen.has(key));
  };
  const first = tick(all, 'All', undefined, (on) => {
    for (const { key } of seen) if (on) chosen.add(key); else chosen.delete(key);
    fill();
  });
  const fill = (): void => {
    list.replaceChildren(first, ...seen.slice(0, SHOWN).map(({ key, label, count }) => {
      const box = h('input', { type: 'checkbox' });
      box.checked = chosen.has(key);
      return tick(box, label, count, (on) => { if (on) chosen.add(key); else chosen.delete(key); show(); });
    }));
    show();
  };
  field.addEventListener('input', () => {
    const typed = field.value.trim().toLowerCase();
    seen = typed ? rows.filter(({ label }) => label.toLowerCase().includes(typed)) : rows;
    if (typed) { chosen.clear(); for (const { key } of seen) chosen.add(key); } // who looks for something wants just that
    fill();
  });
  const done = (): void => { apply(chosen.size === rows.length ? undefined : criteriaOf(choices, (key) => chosen.has(key))); };
  field.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); done(); } });
  const button = h('button', { class: 'to-do to-primary', type: 'button' }, 'Apply');
  onPress(button, done, 'touch');
  fill();
  return h('div', { style: { padding: '6px 2px 2px' } }, field, list, h('div', { class: 'to-actions' }, button));
}
