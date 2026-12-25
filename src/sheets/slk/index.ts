// SYLK, the format of Multiplan that every spreadsheet since has read: lines of records, each a letter with fields behind
// semicolons ('C;Y2;X1;K"text"'). Formulas are in R1C1. It holds values, formulas, number formats and a little of looks.
import type { Format } from '../../core/document/document.ts';
import type { Workbook } from '../model.ts';
import { readSlk } from './read.ts';
import { writeSlk } from './write.ts';

export { readSlk } from './read.ts';
export { writeSlk } from './write.ts';

export const slk: Format<Workbook> = {
  id: 'slk',
  extensions: ['slk', 'sylk'],
  type: 'text/spreadsheet',
  read: (data, options) => readSlk(data, options),
  write: (workbook) => new TextEncoder().encode(writeSlk(workbook)),
};
