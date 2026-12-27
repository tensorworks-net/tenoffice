// Small charts in cells.
import { addSparklines, removeSparklines } from '../../../sheets/edit/drawings.ts';
import { regionOf } from '../../../sheets/edit/region.ts';
import type { SparklineGroup } from '../../../sheets/model.ts';
import { parseRange, rangeName } from '../../../sheets/refs.ts';
import { ask } from '../../kit/form.ts';
import type { SheetsUi } from '../ui.ts';

export async function sparklineDialog(ui: SheetsUi): Promise<void> {
  // As a guess the numbers beside the selected cells, as many of them as there are.
  const { ranges: [range] } = ui.selected, { range: around } = regionOf(ui.document, ui.cells, ui.context), beside = range && around.left < range.left ? { top: range.top, bottom: range.bottom, left: around.left, right: range.left - 1 } : undefined;
  if (beside) while (beside.left < beside.right && typeof ui.calculation.value(ui.index, beside.top, beside.left) !== 'number') beside.left++;
  const given = await ask(ui.kit, 'Sparklines', { fields: { source: { kind: 'text', label: 'Of the numbers in', value: beside ? rangeName(beside) : '', hint: 'B2:M5' }, type: { kind: 'choice', label: 'As', options: [['line', 'Lines'], ['column', 'Columns'], ['winLoss', 'Won and lost'], ['none', 'None: remove them']] } }, done: 'Draw', width: 320, check: ({ source, type }) => (type === 'none' || parseRange(source) ? undefined : 'Write cells, like B2:M5') });
  if (!given) return;
  const source = parseRange(given.source);
  if (given.type === 'none') ui.do((document, selection) => removeSparklines(document, selection));
  else if (source && !ui.do((document, selection) => addSparklines(document, selection, source, given.type as SparklineGroup['type']))) ui.kit.say('Select one cell for each row or column of the numbers');
}
