// A table as a whole, and cells that become several.
import { setRowProps, setTableProps } from '../../../word/edit/tables/look.ts';
import { splitCell } from '../../../word/edit/tables/merge.ts';
import { ask } from '../../kit/form.ts';
import type { WordUi } from '../ui.ts';

export async function splitDialog(ui: WordUi): Promise<void> {
  const given = await ask(ui.kit, 'Split cell', { width: 300, fields: { columns: { kind: 'number', label: 'Columns', value: 2, min: 1, max: 60, half: true }, rows: { kind: 'number', label: 'Rows', value: 1, min: 1, max: 60, half: true } }, done: 'Split' });
  if (given) ui.text((document, at) => splitCell(document, at, Math.round(given.rows ?? 1), Math.round(given.columns ?? 1)));
}

export async function tableDialog(ui: WordUi): Promise<void> {
  const { cells } = ui;
  if (!cells) return;
  const { props } = cells.table, row = cells.table.rows[cells.rect.top], margins = props.cellMargins ?? {};
  const before = { align: props.align ?? 'start', indent: props.indent ?? 0, height: row?.props.height?.points, top: margins.top ?? 0, bottom: margins.bottom ?? 0, start: margins.start ?? 5.4, end: margins.end ?? 5.4, cellSpacing: props.cellSpacing ?? 0, together: row?.props.cantSplit ?? false, title: props.title ?? '' };
  const given = await ask(ui.kit, 'Table', {
    fields: {
      align: { kind: 'choice', label: 'Table on the page', value: before.align, options: [['start', 'Left'], ['center', 'Center'], ['end', 'Right']], half: true }, indent: { kind: 'number', label: 'Indent', unit: 'length', value: before.indent, half: true },
      height: { kind: 'number', label: 'Height of the row, at least', unit: 'length', value: before.height, min: 0, optional: true, half: true }, cellSpacing: { kind: 'number', label: 'Space between cells', unit: 'pt', value: before.cellSpacing, min: 0, half: true },
      top: { kind: 'number', label: 'Margin in cells: top', unit: 'length', value: before.top, min: 0, half: true }, bottom: { kind: 'number', label: 'Bottom', unit: 'length', value: before.bottom, min: 0, half: true },
      start: { kind: 'number', label: 'Left', unit: 'length', value: before.start, min: 0, half: true }, end: { kind: 'number', label: 'Right', unit: 'length', value: before.end, min: 0, half: true },
      together: { kind: 'check', label: 'Rows stay on one page', value: before.together }, title: { kind: 'text', label: 'Description', value: before.title },
    },
  });
  if (!given) return;
  const { top = 0, bottom = 0, start = 0, end = 0 } = given;
  ui.text((document, at) => setTableProps(document, at, {
    align: given.align as 'start', indent: given.indent ?? null, cellSpacing: given.cellSpacing || null, title: given.title || null, ...((top !== before.top || bottom !== before.bottom || start !== before.start || end !== before.end) && { cellMargins: { top, bottom, start, end } }),
  }), 'table');
  if (given.together !== before.together || given.height !== before.height) ui.text((document, at) => setRowProps(document, at, { cantSplit: given.together || null, ...(given.height !== before.height && { height: given.height ? { points: given.height, rule: 'atLeast' as const } : null }) }), 'table');
}
