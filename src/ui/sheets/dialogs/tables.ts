// Tables: made of the cells around, called something, and with other cells.
import { createTable, renameTable, resizeTable } from '../../../sheets/edit/tables.ts';
import { regionOf } from '../../../sheets/edit/region.ts';
import { select } from '../../../sheets/edit/selection.ts';
import { nameProblem } from '../../../sheets/names.ts';
import { parseRange, rangeName } from '../../../sheets/refs.ts';
import { chain } from '../../../core/document/op.ts';
import { ask } from '../../kit/form.ts';
import { tableHere } from '../here.ts';
import type { SheetsUi } from '../ui.ts';
import { NAME_PROBLEMS } from './names.ts';

export async function tableDialog(ui: SheetsUi): Promise<void> {
  const { range, header } = regionOf(ui.document, ui.cells, ui.context), given = await ask(ui.kit, 'Table', { fields: { range: { kind: 'text', label: 'Cells', value: rangeName(range) }, header: { kind: 'check', label: 'The first row has headings', value: header } }, done: 'Make a table', check: (values) => (parseRange(values.range) ? undefined : 'Write cells, like A1:D20'), width: 320 });
  const cells = given && parseRange(given.range);
  if (cells && !ui.do((document) => createTable(document, select(ui.index, cells), { header: given.header }, ui.context))) ui.kit.say('There cannot be a table here');
}

export async function tableNameDialog(ui: SheetsUi): Promise<void> {
  const here = tableHere(ui);
  if (!here) return;
  const { name, range } = here.table, given = await ask(ui.kit, 'Table', { fields: { name: { kind: 'text', label: 'Name', value: name }, range: { kind: 'text', label: 'Cells', value: range } }, width: 320, check: (values) => {
    const problem = values.name === name ? undefined : nameProblem(ui.document, values.name, { except: name });
    return problem ? NAME_PROBLEMS[problem] : parseRange(values.range) ? undefined : 'Write cells, like A1:D20';
  } });
  if (!given) return;
  ui.do((document, selection) => chain(document, selection, (now, at) => (given.name === name ? { ops: [], selection: at } : renameTable(now, at, given.name)), (now, at) => (given.range === range ? { ops: [], selection: at } : resizeTable(now, at, parseRange(given.range)!))));
}
