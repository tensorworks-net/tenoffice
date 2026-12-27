// Questions that take one or two answers.
import { fillSeries, type SeriesRule } from '../../../sheets/edit/fill.ts';
import type { Axis } from '../../../sheets/edit/lines.ts';
import { protectSheet } from '../../../sheets/edit/page.ts';
import { setSize } from '../../../sheets/edit/sizes.ts';
import { geometryOf } from '../../../sheets/layout/geometry.ts';
import { ask } from '../../kit/form.ts';
import { ALLOWED } from '../protection.ts';
import type { SheetsUi } from '../ui.ts';

export async function sizeDialog(ui: SheetsUi, axis: Axis): Promise<void> {
  const { rows, columns } = geometryOf(ui.document, ui.sheet, ui.view.environment.fonts), { active } = ui.selected, now = axis === 'rows' ? rows.size(active.row) : columns.size(active.column);
  const given = await ask(ui.kit, axis === 'rows' ? 'Row height' : 'Column width', { fields: { size: { kind: 'number', label: axis === 'rows' ? 'Height' : 'Width', unit: 'pt', value: Math.round(now * 100) / 100, min: 0, max: axis === 'rows' ? 409 : 1340 } }, width: 280 });
  if (given?.size !== undefined) ui.do((document, selection) => setSize(document, selection, axis, given.size!), axis === 'rows' ? 'formatRows' : 'formatColumns');
}

export async function seriesDialog(ui: SheetsUi): Promise<void> {
  const { ranges: [range] } = ui.selected, isWide = range !== undefined && range.right - range.left > range.bottom - range.top;
  const given = await ask(ui.kit, 'Fill a series', { fields: {
    type: { kind: 'choice', label: 'Each is', options: [['linear', 'More by the step'], ['growth', 'Times the step'], ['days', 'Days later'], ['weekdays', 'Workdays later'], ['months', 'Months later'], ['years', 'Years later']] }, along: { kind: 'choice', label: 'Along', value: isWide ? 'rows' : 'columns', options: [['columns', 'Columns'], ['rows', 'Rows']] },
    step: { kind: 'number', label: 'Step', value: 1, half: true }, stop: { kind: 'number', label: 'Up to', half: true, optional: true },
  }, done: 'Fill' });
  if (given && !ui.do((document, selection) => fillSeries(document, selection, { type: given.type as SeriesRule['type'], step: given.step ?? 1, ...(given.stop !== undefined && { stop: given.stop }), byRow: given.along === 'rows' }))) ui.kit.say('Select the first number and the cells to fill');
}

export async function protectDialog(ui: SheetsUi): Promise<void> {
  if (ui.sheet.protection) {
    ui.do((document, selection) => protectSheet(document, selection, null));
    ui.kit.say('The sheet is no longer protected');
    return;
  }
  const given = await ask(ui.kit, 'Protect the sheet', { fields: Object.fromEntries(ALLOWED.map(([name, label]) => [name, { kind: 'check', label, half: true } as const])), done: 'Protect' });
  if (given) ui.do((document, selection) => protectSheet(document, selection, ALLOWED.flatMap(([name]) => (new Map(Object.entries(given)).get(name) ? [name] : []))));
}
