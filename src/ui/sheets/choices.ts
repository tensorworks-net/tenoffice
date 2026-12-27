// The list of a cell that takes only some values.
import { validChoices } from '../../sheets/edit/conditions.ts';
import { enterValue } from '../../sheets/edit/enter.ts';
import { cellRange, select } from '../../sheets/edit/selection.ts';
import type { SheetHit } from '../../sheets/layout/hit.ts';
import { generalText } from '../../sheets/number/index.ts';
import { h } from '../kit/dom.ts';
import { optionList } from '../kit/content.ts';
import { below } from './places.ts';
import type { SheetsUi } from './ui.ts';

export function openChoices(ui: SheetsUi, { row, column }: Extract<SheetHit, { type: 'list' }>): void {
  const { index } = ui, at = select(index, cellRange({ row, column })), all = validChoices(ui.document, at, ui.context) ?? [], now = ui.calculation.value(index, row, column);
  const text = (value: unknown): string => (typeof value === 'number' ? generalText(value) ?? String(value) : typeof value === 'object' && value !== null && 'error' in value ? String(value.error) : typeof value === 'boolean' ? String(value).toUpperCase() : String(value ?? ''));
  const { element } = optionList(all.map((value) => ({ value: text(value) })), text(now), (picked) => {
    ui.kit.closeAll(true);
    const value = all.find((one) => text(one) === picked);
    if (value !== undefined) ui.do((document, selection) => ({ ops: enterValue(document, at, value).ops, selection }));
  });
  ui.kit.open({ anchor: below(ui, row, column), content: all.length ? element : h('div', { class: 'to-heading' }, 'The list is empty'), role: 'listbox', label: 'Values', width: 180, byKeys: true });
}
