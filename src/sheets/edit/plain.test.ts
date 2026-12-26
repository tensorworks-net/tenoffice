import { expect, test } from 'vitest';
import { decodeDocument, encodeDocument } from '../../core/edit/binary/index.ts';
import { fromPlain, toPlain } from './plain.ts';
import { sheet, workbook } from './testing.ts';

test('a workbook comes back as it was, with its cells', () => {
  const book = workbook([sheet('S', { A1: 'x', B2: 2.5, C3: '=SUM(A1:B2)' }), sheet('T', { XFD1048576: true })]);
  const back = fromPlain(decodeDocument(encodeDocument(toPlain(book))));
  expect(back).toEqual(book);
  expect([...back.sheets[0]!.grid.cells()]).toEqual([...book.sheets[0]!.grid.cells()]);
});
