// Spreadsheets of Lotus 1-2-3, of all its versions, of Symphony and of Microsoft Works, which wrote them as well: .wks, .wk1, .wk2,
// .wk3, .wk4 and .123. They are read and not written. Of formulas there are the results; colors, borders and charts are left out.
import type { Format } from '../../core/document/document.ts';
import { DocumentError } from '../../core/error.ts';
import type { Workbook } from '../model.ts';
import type { OldReadOptions } from './book.ts';
import { readNew } from './new.ts';
import { readOld } from './old.ts';

export function readLotus(data: Uint8Array, options: OldReadOptions = {}): Workbook {
  const [first, second, length] = data;
  if (data.length < 6 || (first !== 0 && first !== 0xff) || second !== 0 || (length !== 2 && length !== 26)) throw new DocumentError('damaged', 'This is not a spreadsheet of Lotus 1-2-3');
  return length === 2 ? readOld(data, options) : readNew(data, options);
}

export const lotus: Format<Workbook> = {
  id: 'lotus',
  extensions: ['wk1', 'wk2', 'wk3', 'wk4', 'wks', '123'],
  type: 'application/vnd.lotus-1-2-3',
  read: (data, options) => readLotus(data, options),
};
