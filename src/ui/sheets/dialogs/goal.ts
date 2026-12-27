// Which number a cell has to have for a formula to come to what is wanted.
import { enterValue } from '../../../sheets/edit/enter.ts';
import { select } from '../../../sheets/edit/selection.ts';
import { cellName, parseCell } from '../../../sheets/refs.ts';
import { ask } from '../../kit/form.ts';
import type { SheetsUi } from '../ui.ts';

export async function goalDialog(ui: SheetsUi): Promise<void> {
  const { active, index } = { ...ui.selected }, given = await ask(ui.kit, 'Goal seek', { fields: {
    cell: { kind: 'text', label: 'The formula in', value: cellName(active.row, active.column), half: true }, target: { kind: 'number', label: 'is to be', half: true }, changing: { kind: 'text', label: 'By changing the number in', hint: 'B2' },
  }, done: 'Seek', check: ({ cell, changing, target }) => (parseCell(cell) && parseCell(changing) ? (target === undefined ? 'Write the number that is wanted' : undefined) : 'Write a cell, like B2') });
  const cell = given && parseCell(given.cell), changing = given && parseCell(given.changing);
  if (!given || !cell || !changing || given.target === undefined) return;
  const { seekGoal } = await import('../../../sheets/formula/analysis/goal.ts'), found = seekGoal(ui.calculation, { cell: { sheet: index, ...cell }, target: given.target, changing: { sheet: index, ...changing } });
  if (!found?.reached) { ui.kit.say(found ? 'No number gets there' : 'The formula does not depend on that cell'); return; }
  ui.do((document, selection) => ({ ops: enterValue(document, select(index, cellName(changing.row, changing.column)), found.value).ops, selection }));
}
