// All rules by which cells of this sheet look different, to be changed and removed.
import { addCondition, changeCondition, removeCondition } from '../../../sheets/edit/conditions.ts';
import type { ConditionalFormat, ConditionalRule } from '../../../sheets/model.ts';
import { rangeName, parseRanges } from '../../../sheets/refs.ts';
import { h, icon, onPress } from '../../kit/dom.ts';
import { ask, openDialog } from '../../kit/form.ts';
import { edit, trash } from '../../kit/icons/base.ts';
import { LOOKS, lookField, lookOf } from '../conditions.ts';
import type { SheetsUi } from '../ui.ts';

const COMPARED: Readonly<Record<string, string>> = { lessThan: '<', lessThanOrEqual: '≤', equal: '=', notEqual: '≠', greaterThanOrEqual: '≥', greaterThan: '>', between: 'between', notBetween: 'not between' };
const TEXTS = { contains: 'contains', notContains: 'does not contain', beginsWith: 'begins with', endsWith: 'ends with' } as const;

export function ruleText(rule: ConditionalRule): string {
  switch (rule.type) {
    case 'cell': return `Value ${COMPARED[rule.operator]} ${rule.formulas.join(' and ')}`;
    case 'formula': return `=${rule.formulas[0] ?? ''}`;
    case 'text': return `Text ${TEXTS[rule.operator]} “${rule.text}”`;
    case 'date': return `Date: ${rule.period.replace(/([A-Z]|\d+)/g, ' $1').toLowerCase()}`;
    case 'top': return `${rule.bottom ? 'Bottom' : 'Top'} ${rule.rank}${rule.percent ? '%' : ''}`;
    case 'average': return rule.below ? 'Below average' : 'Above average';
    case 'scale': return 'Color scale';
    case 'bar': return 'Bars';
    case 'icons': return 'Icons';
    case 'blanks': return 'Empty';
    case 'noBlanks': return 'Not empty';
    case 'errors': return 'Errors';
    case 'noErrors': return 'No errors';
    case 'duplicates': return 'Duplicates';
    case 'unique': return 'Values that are there once';
  }
}

export function rulesDialog(ui: SheetsUi): void {
  const list = h('div', {}), small = (label: string, path: string, run: () => void): HTMLElement => {
    const button = h('button', { class: 'to-b', type: 'button', 'aria-label': label, title: label }, icon(path, 16));
    onPress(button, run);
    return button;
  };
  const css = ({ format, rule }: ConditionalFormat) => {
    const colors = rule.type === 'bar' ? [rule.color, rule.color] : rule.type === 'scale' ? rule.stops.map(({ color }) => color) : [];
    if (colors.length) return { background: `linear-gradient(90deg, ${colors.map((color) => ('auto' in color ? '#fff' : ui.palette.css(color))).join(', ')})` };
    const color = format?.font?.color, fill = format?.fill?.type === 'pattern' ? format.fill.color : undefined;
    return { background: fill && !('auto' in fill) ? ui.palette.css(fill) : '#fff', color: color && !('auto' in color) ? ui.palette.css(color) : '#000', 'font-weight': format?.font?.bold ? '700' : '400' };
  };
  const change = async (item: number, { ranges, rule, format }: ConditionalFormat): Promise<void> => {
    const formulas = 'formulas' in rule ? rule.formulas : undefined, isFree = (rule.type === 'cell' || rule.type === 'formula') && formulas !== undefined, look = LOOKS.find(([, one]) => JSON.stringify(one) === JSON.stringify(format))?.[0];
    const given = await ask(ui.kit, 'Rule', { fields: {
      ranges: { kind: 'text', label: 'Cells', value: ranges }, ...(isFree && { formula: { kind: 'text', label: 'Value or formula', value: formulas[0] ?? '' } as const, ...(formulas[1] !== undefined && { other: { kind: 'text', label: 'And', value: formulas[1] } as const }) }),
      ...(format && { look: { ...lookField, value: look ?? '', options: [...(look ? [] : [['', 'As it is'] as const]), ...lookField.options] } }),
    }, check: (values) => (parseRanges((values as { ranges: string }).ranges).length ? undefined : 'There are no such cells') }) as { readonly ranges: string; readonly formula?: string; readonly other?: string; readonly look?: string } | undefined;
    if (given) {
      const next = given.formula === undefined ? rule : { ...rule, formulas: [given.formula.replace(/^=/, ''), ...(given.other === undefined ? [] : [given.other.replace(/^=/, '')])] } as ConditionalRule;
      ui.do((document, selection) => changeCondition(document, selection, item, { ranges: parseRanges(given.ranges).map(rangeName).join(' '), rule: next, ...(given.look && { format: lookOf(given.look) }) }, ui.context), 'formatCells');
    }
    rulesDialog(ui);
  };
  const show = (): void => {
    const { conditions = [] } = ui.sheet;
    list.replaceChildren(...conditions.map((one, item) => h('div', { style: { display: 'flex', 'align-items': 'center', gap: '10px', padding: '3px 2px' } },
      h('span', { style: { flex: 'none', width: '64px', padding: '3px 0', 'border-radius': '4px', 'text-align': 'center', ...css(one) } }, one.format ? 'Abc' : '\u00a0'), h('span', { style: { flex: '1', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' } }, ruleText(one.rule)),
      h('span', { style: { opacity: '0.75' } }, one.ranges), small('Change', edit, () => { dialog.close(); void change(item, one); }), small('Remove', trash, () => { ui.do((document, selection) => removeCondition(document, selection, item), 'formatCells'); show(); }))),
    ...(conditions.length ? [] : [h('p', { style: { margin: '2px', opacity: '0.8' } }, 'No rules in this sheet')]));
  };
  show();
  const add = h('button', { class: 'to-do', type: 'button' }, 'Add a formula');
  onPress(add, () => {
    dialog.close();
    void (async () => {
      const given = await ask(ui.kit, 'Rule', { fields: { formula: { kind: 'text', label: 'Cells for which this is true', value: '=' }, look: lookField }, done: 'Add' });
      if (given) ui.do((document, selection) => addCondition(document, selection, { rule: { type: 'formula', formulas: [given.formula.replace(/^=/, '')] }, format: lookOf(given.look) }, ui.context), 'formatCells');
    })();
  });
  const dialog = openDialog(ui.kit, 'Conditional formatting', h('div', { style: { padding: '6px' } }, list, h('div', { class: 'to-actions', style: { 'margin-top': '10px' } }, add)), { width: 520 });
}
