import { expect, test } from 'vitest';
import { readFrozen, writeFrozen } from './frozen.ts';

test('frozen rows are counted from the start of the sheet here, and from the first one in sight in the files of Excel', () => {
  const read = readFrozen({ rows: 2, columns: 0, topLeft: 'A7', paneTopLeft: 'A9' });
  expect(read).toEqual({ frozenRows: 8 });
  expect(writeFrozen({ ...read, topLeft: 'A7' })).toEqual({ rows: 2, columns: 0, topLeft: 'A7', paneTopLeft: 'A9' });
  expect(readFrozen({ rows: 3, columns: 0, topLeft: 'B1', paneTopLeft: 'A49' })).toEqual({ frozenRows: 3, paneTopLeft: 'A49' });
});

test('a window that begins behind what is frozen shows all of that', () => {
  expect(writeFrozen({ frozenRows: 1, frozenColumns: 2, topLeft: 'A7' })).toEqual({ rows: 1, columns: 2, topLeft: 'A1', paneTopLeft: 'C2' });
});
