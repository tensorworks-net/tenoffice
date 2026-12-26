import { isDrawingSelection, isTextSelection } from '@tensorworks-net/tenoffice/core/edit';
import { createWorkbook, write, type Workbook } from '@tensorworks-net/tenoffice/sheets';
import { isSheetSelection, workbooks } from '@tensorworks-net/tenoffice/sheets/edit';
import type { WorkbookSelection } from '@tensorworks-net/tenoffice/sheets/input';
import type { Kind } from './kinds.ts';

const ORDERS = [['Chair', 12, 420], ['Table', 1, 1900], ['Lamp', 7, 160], ['Shelf', 3, 780]] as const;

export const sheets: Kind<Workbook, WorkbookSelection> = {
  type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ...workbooks,
  begin: () => createWorkbook({ sheets: [
    {
      name: 'Orders', columns: [16, 10, 10, 12],
      rows: [
        ['Article', 'Number', 'Price', 'Amount'],
        ...ORDERS.map(([article, number, price], i) => [article, number, price, { formula: `B${i + 2}*C${i + 2}` }]),
        ['Together', null, null, { formula: 'SUM(D2:D5)' }],
      ],
    },
    { name: 'Notes', rows: [['What one writes in a cell is in the other window at once.'], ['If a row comes in above, the formulas of both go along.']] },
  ] }),
  write: (workbook) => write(workbook),
  isSelection: (value) => isSheetSelection(value) || isDrawingSelection(value) || isTextSelection(value),
};
