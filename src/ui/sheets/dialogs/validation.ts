// What may be typed into cells.
import { setValidation, validationsAt } from '../../../sheets/edit/conditions.ts';
import { listOf } from '../../../sheets/validation-list.ts';
import type { Comparison, Validation } from '../../../sheets/model.ts';
import { parseArea } from '../../../sheets/refs.ts';
import { h } from '../../kit/dom.ts';
import { openDialog, formOf } from '../../kit/form.ts';
import type { SheetsUi } from '../ui.ts';

const TYPES = [['any', 'Anything'], ['list', 'One of a list'], ['whole', 'A whole number'], ['decimal', 'A number'], ['date', 'A date'], ['time', 'A time'], ['textLength', 'A text of a length'], ['custom', 'By a formula']] as const;
const COMPARED = [['between', 'between'], ['notBetween', 'not between'], ['equal', 'equal to'], ['notEqual', 'not equal to'], ['greaterThan', 'more than'], ['lessThan', 'less than'], ['greaterThanOrEqual', 'at least'], ['lessThanOrEqual', 'at most']] as const;

// A list is written out, 'Yes, No', or it is in cells.
export const listFormula = (typed: string): string => { const text = typed.trim().replace(/^=/, ''); return typed.trim().startsWith('=') || parseArea(text) ? text : listOf(text.split(',').map((item) => item.trim()).filter(Boolean)); };
const listText = (formula: string): string => (/^".*"$/.test(formula) ? formula.slice(1, -1).replaceAll('""', '"').replaceAll(',', ', ') : `=${formula}`);

export async function validationDialog(ui: SheetsUi): Promise<void> {
  const now: Partial<Validation> = validationsAt(ui.document, ui.cells)[0]?.value ?? { type: 'list' }, box = h('div', {});
  await Promise.resolve();
  // What is asked for depends on what kind it is, so the form is made again for another.
  const show = (type: Validation['type'], kept: Partial<Validation>): void => {
    const { formulas: [first = '', second = ''] = [], operator = 'between' } = kept, isCompared = !['any', 'list', 'custom'].includes(type), isPair = operator === 'between' || operator === 'notBetween';
    const form = formOf(ui.kit, {
      fields: {
        type: { kind: 'choice', label: 'Allow', value: type, options: TYPES, ...(isCompared && { half: true as const }) }, ...(isCompared && { operator: { kind: 'choice', label: 'that is', value: operator, options: COMPARED, half: true } as const }),
        ...(type === 'list' && { first: { kind: 'text', label: 'Values, or the cells with them', value: first ? listText(first) : '', hint: 'Yes, No' } as const }), ...(type === 'custom' && { first: { kind: 'text', label: 'Formula that is true for what may be typed', value: `=${first}` } as const }),
        ...(isCompared && { first: { kind: 'text', label: isPair ? 'From' : 'Value', value: first, ...(isPair && { half: true as const }) } as const, ...(isPair && { second: { kind: 'text', label: 'To', value: second, half: true } as const }) }),
        ...(type !== 'any' && {
          message: { kind: 'text', label: 'What is said when it is wrong', value: now.error?.message ?? '' } as const, style: { kind: 'choice', label: 'Then', value: now.error?.show === false ? 'none' : now.error?.style ?? 'stop', options: [['stop', 'it is refused'], ['warning', 'there is a warning'], ['none', 'it is taken anyway']], half: true } as const, prompt: { kind: 'text', label: 'Hint for the cell', value: now.prompt?.message ?? '', half: true } as const,
          ...(type === 'list' && { dropdown: { kind: 'check', label: 'Show the list in the cell', value: now.dropdown ?? true } as const }), blank: { kind: 'check', label: 'It may be empty', value: now.allowBlank ?? true } as const,
        }),
      },
      changed: (values) => {
        const { type: next, operator: how } = values as { readonly type: Validation['type']; readonly operator?: Comparison };
        if (next !== type || (how && how !== operator)) show(next, { ...(how && { operator: how }) });
      },
      check: (values) => ((values as { readonly first?: string }).first?.replace(/^=/, '').trim() === '' ? 'Write what may be typed' : undefined),
    }, (values) => {
      const { first: from = '', second: to = '', operator: how, message, style, prompt, dropdown, blank } = values as Readonly<Record<string, string>> & { readonly dropdown?: boolean; readonly blank?: boolean };
      dialog.close();
      const formulas = type === 'list' ? [listFormula(from)] : [from, ...(isCompared && isPair ? [to] : [])].map((one) => one.trim().replace(/^=/, ''));
      ui.do((document, selection) => setValidation(document, selection, type === 'any' ? null : {
        type, formulas, ...(how && { operator: how as Comparison }), allowBlank: Boolean(blank), ...(dropdown === false && { dropdown }), error: { show: style !== 'none', style: style === 'warning' ? 'warning' : 'stop', ...(message && { message }) }, ...(prompt && { prompt: { show: true, message: prompt } }),
      }, ui.context));
    });
    box.replaceChildren(form);
  };
  show(now.type ?? 'list', now);
  const dialog = openDialog(ui.kit, 'Data validation', box, { width: 420 });
}
