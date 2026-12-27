// Sorting by up to three columns.
import { select } from '../../../sheets/edit/selection.ts';
import { regionOf } from '../../../sheets/edit/region.ts';
import { sortCells } from '../../../sheets/edit/sort.ts';
import { columnName } from '../../../sheets/refs.ts';
import { ask } from '../../kit/form.ts';
import type { SheetsUi } from '../ui.ts';

// What the columns are called: by their headings, if there are any.
export function columnsOf(ui: SheetsUi): { readonly range: ReturnType<typeof regionOf>['range']; readonly header: boolean; readonly options: readonly (readonly [string, string])[] } {
  const { range, header } = regionOf(ui.document, ui.cells, ui.context), options = Array.from({ length: Math.min(200, range.right - range.left + 1) }, (_, i) => {
    const column = range.left + i, name = header ? ui.calculation.value(ui.index, range.top, column) : undefined;
    return [String(column), name === undefined || name === '' ? `Column ${columnName(column)}` : String(name)] as const;
  });
  return { range, header, options };
}

export async function sortDialog(ui: SheetsUi): Promise<void> {
  const { range, header, options } = columnsOf(ui), orders = [['up', 'A to Z'], ['down', 'Z to A']] as const, column = String(ui.selected.active.column), others = [['', ''], ...options] as const;
  const given = await ask(ui.kit, 'Sort', { fields: {
    first: { kind: 'choice', label: 'By', options, value: column, half: true }, order: { kind: 'choice', label: 'Order', options: orders, half: true }, second: { kind: 'choice', label: 'Then by', options: others, half: true }, order2: { kind: 'choice', label: 'Order', options: orders, half: true },
    third: { kind: 'choice', label: 'Then by', options: others, half: true }, order3: { kind: 'choice', label: 'Order', options: orders, half: true }, header: { kind: 'check', label: 'The first row has headings', value: header }, caseSensitive: { kind: 'check', label: 'Match case' },
  }, done: 'Sort' });
  if (!given) return;
  const keys = ([[given.first, given.order], [given.second, given.order2], [given.third, given.order3]] as const).flatMap(([at, order]) => (at ? [{ at: Number(at), descending: order === 'down' }] : []));
  if (!ui.do((document, selection) => ({ ops: sortCells(document, select(ui.index, range), keys, { ...ui.context, header: given.header, caseSensitive: given.caseSensitive }).ops, selection }), 'sort')) ui.kit.say('These are in order already');
}
