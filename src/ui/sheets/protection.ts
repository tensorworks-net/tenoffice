// What cannot be changed on a sheet that is protected. The commands do not ask, so what they would do is looked at before it is done.
import type { Op } from '../../core/document/op.ts';
import { isEditable } from '../../sheets/edit/page.ts';
import { areCells, type WorkbookSelection } from '../../sheets/input/selection.ts';
import type { Workbook } from '../../sheets/model.ts';

// As files call it: what whoever protects a sheet can leave to the others.
export type Allowed = 'formatCells' | 'formatColumns' | 'formatRows' | 'insertColumns' | 'insertRows' | 'insertHyperlinks' | 'deleteColumns' | 'deleteRows' | 'sort' | 'autoFilter' | 'pivotTables' | 'objects';
export const ALLOWED: readonly (readonly [Allowed, string])[] = [
  ['formatCells', 'Format cells'], ['formatColumns', 'Format columns'], ['formatRows', 'Format rows'], ['insertColumns', 'Insert columns'], ['insertRows', 'Insert rows'], ['insertHyperlinks', 'Insert links'],
  ['deleteColumns', 'Delete columns'], ['deleteRows', 'Delete rows'], ['sort', 'Sort'], ['autoFilter', 'Use filters'], ['pivotTables', 'Use pivot tables'], ['objects', 'Edit pictures and charts'],
];

// Of the sheet itself, not of what is in it.
const FREE: ReadonlySet<unknown> = new Set(['protection', 'view', 'name', 'state', 'tabColor', 'page']);

export function isRefused({ sheets, ...workbook }: Workbook, selection: WorkbookSelection, ops: readonly Op[], needs?: Allowed): boolean {
  const isMeant = ops.some(({ path: [first, index, part] }) => {
    const sheet = first === 'sheets' && typeof index === 'number' ? sheets[index] : undefined;
    return sheet?.protection !== undefined && part !== undefined && !FREE.has(part) && !(needs && sheet.protection.allowed.includes(needs));
  });
  return isMeant && !(areCells(selection) && isEditable({ sheets, ...workbook }, selection));
}
