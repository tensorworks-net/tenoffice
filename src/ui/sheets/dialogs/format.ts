// All of how cells look that has no button of its own.
import { formatValue } from '../../../sheets/number/index.ts';
import type { CellAlign } from '../../../sheets/model.ts';
import { h } from '../../kit/dom.ts';
import { ask } from '../../kit/form.ts';
import type { SheetsUi } from '../ui.ts';

export async function formatDialog(ui: SheetsUi): Promise<void> {
  const { cellFormat: { number = 'General', align = {}, locked: isLocked = true, formulaHidden = false }, selected: { active }, options: { locale } } = ui, value = ui.calculation.value(ui.index, active.row, active.column);
  const seen = h('div', { style: { 'grid-column': '1 / -1', padding: '8px 10px', 'border-radius': '6px', background: '#ffffff1a', 'min-height': '35px', overflow: 'hidden', 'white-space': 'nowrap' } });
  const show = (code: string): void => { seen.textContent = value === undefined || typeof value === 'object' ? '' : formatValue(value, code || 'General', { ...(locale && { locale }) }).text; };
  show(number);
  const given = await ask(ui.kit, 'Format cells', { fields: {
    number: { kind: 'text', label: 'Number format', value: number }, horizontal: { kind: 'choice', label: 'Across', value: align.horizontal ?? 'general', options: [['general', 'As it comes'], ['left', 'Left'], ['center', 'Center'], ['right', 'Right'], ['fill', 'Repeated'], ['justify', 'Justified'], ['centerContinuous', 'Center over empty cells'], ['distributed', 'Spread out']], half: true },
    vertical: { kind: 'choice', label: 'Down', value: align.vertical ?? 'bottom', options: [['top', 'Top'], ['center', 'Middle'], ['bottom', 'Bottom'], ['justify', 'Justified'], ['distributed', 'Spread out']], half: true },
    indent: { kind: 'number', label: 'Indent', value: align.indent ?? 0, min: 0, max: 250, step: 1, half: true }, rotation: { kind: 'number', label: 'Turned by', unit: '°', value: typeof align.rotation === 'number' ? align.rotation : 0, min: -90, max: 90, step: 5, half: true },
    wrap: { kind: 'check', label: 'Wrap text', value: align.wrap ?? false, half: true }, shrink: { kind: 'check', label: 'Shrink to fit', value: align.shrink ?? false, half: true },
    locked: { kind: 'check', label: 'Locked', value: isLocked, half: true }, hidden: { kind: 'check', label: 'Hide the formula', value: formulaHidden, half: true },
  }, changed: (values) => { show(values.number); }, more: seen });
  if (!given) return;
  const { indent, rotation = 0, wrap, shrink, locked, hidden, horizontal, vertical } = given, code = given.number.trim();
  ui.setFormat({
    ...(code !== number && { number: !code || code === 'General' ? null : code }), locked: locked ? null : false, formulaHidden: hidden || null,
    align: { horizontal: horizontal === 'general' ? null : horizontal as NonNullable<CellAlign['horizontal']>, vertical: vertical === 'bottom' ? null : vertical as NonNullable<CellAlign['vertical']>, indent: indent || null, rotation: align.rotation === 'stacked' && !rotation ? 'stacked' : rotation || null, wrap: wrap || null, shrink: shrink || null },
  });
}
