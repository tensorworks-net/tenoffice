// Excel's files up to 2003: .xls and .xlt.
import type { Format } from '../../core/document/document.ts';
import type { Workbook } from '../model.ts';
import { readWorkbook } from './read/workbook.ts';
import { writeWorkbook } from './write/workbook.ts';

export const xls: Format<Workbook> = {
  id: 'xls',
  extensions: ['xls', 'xlt'],
  type: 'application/vnd.ms-excel',
  read: readWorkbook,
  write: writeWorkbook,
};
