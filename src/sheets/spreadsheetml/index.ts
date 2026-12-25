// SpreadsheetML 2003: a workbook as one XML file.
import type { Format } from '../../core/document/document.ts';
import type { Workbook } from '../model.ts';
import { readSpreadsheetml } from './read.ts';
import { writeSpreadsheetml } from './write.ts';

export const spreadsheetml: Format<Workbook> = {
  id: 'xml-excel2003',
  extensions: ['xml'],
  type: 'application/vnd.ms-excel',
  read: (data, options) => readSpreadsheetml(data, options),
  write: (workbook) => new TextEncoder().encode(writeSpreadsheetml(workbook)),
};
