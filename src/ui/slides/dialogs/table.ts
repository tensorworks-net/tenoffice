// A cell that becomes several.
import { splitCell } from '../../../core/drawing/edit/table.ts';
import { ask } from '../../kit/form.ts';
import type { SlidesUi } from '../ui.ts';

export async function splitDialog(ui: SlidesUi): Promise<void> {
  const given = await ask(ui.kit, 'Split cell', { width: 300, fields: { columns: { kind: 'number', label: 'Columns', value: 2, min: 1, max: 60, half: true }, rows: { kind: 'number', label: 'Rows', value: 1, min: 1, max: 60, half: true } }, done: 'Split' });
  if (given) ui.inCells((document, at) => splitCell(document, at, Math.round(given.rows ?? 1), Math.round(given.columns ?? 1)));
}
