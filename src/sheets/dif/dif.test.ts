import { expect, test } from 'vitest';
import { createWorkbook } from '../create.ts';
import { gridOf } from '../grid.ts';
import { readDif, writeDif } from './index.ts';

const HEAD = 'TABLE\n0,1\n"Name"\nVECTORS\n0,2\n""\nTUPLES\n0,2\n""\nDATA\n0,0\n""\n';

test('values are pairs of lines, rows begin with BOT', () => {
  const [sheet] = readDif(`${HEAD}-1,0\nBOT\n1,0\n"a ""b"""\n0,12.5\nV\n-1,0\nBOT\n0,1\nTRUE\n0,0\nNA\n-1,0\nEOD\n`).sheets;
  expect(sheet!.name).toBe('Name');
  expect([...sheet!.grid.cells()]).toEqual([
    [0, 0, { value: 'a "b"' }],
    [0, 1, { value: 12.5 }],
    [1, 0, { value: true }],
    [1, 1, { value: { error: '#N/A' } }],
  ]);
});

test('what is written is read again', () => {
  const grid = gridOf({ cells: [[0, 1, { value: 'two\nlines, "quoted"' }], [2, 0, { value: -1e-7 }], [2, 2, { value: false }]] });
  expect(readDif(writeDif(createWorkbook({ sheets: [{ name: 'S', grid }] }))).sheets[0]!.grid.toJSON()).toEqual(grid.toJSON());
});

test('a sparse sheet keeps empty rows without writing a rectangle of empty cells', () => {
  const grid = gridOf({ cells: [[0, 0, { value: 1 }], [4096, 255, { value: 2 }]] });
  const data = writeDif(createWorkbook({ sheets: [{ name: 'S', grid }] }));
  expect(data.length).toBeLessThan(100_000);
  expect(readDif(data).sheets[0]!.grid.toJSON()).toEqual(grid.toJSON());
});

test('a line of a text may begin like a record', () => {
  const texts = ['x\n0,9 g/kg', '"\n1,2\n"', 'a\n-1,0\nb', '"', 'end\n'];
  const read = readDif(writeDif(createWorkbook({ sheets: [{ name: 'S', rows: [texts, ['last']] }] })));
  expect([...read.sheets[0]!.grid.cells()].map(([, , { value }]) => value)).toEqual([...texts, 'last']);
});

test('a text whose quotes are never closed ends with the next record', () => {
  const read = readDif(['TABLE', '0,1', '""', 'DATA', '0,0', '""', '-1,0', 'BOT', '1,0', '"open', '0,5', 'V', '-1,0', 'EOD'].join('\n'));
  expect([...read.sheets[0]!.grid.cells()].map(([, , { value }]) => value)).toEqual(['"open', 5]);
});

test('a complete record inside quoted text is still part of the text', () => {
  const texts = ['x\n0,5\nV\ny', 'x\n-1,0\nBOT\ny', 'x\n-1,0\nEOD\ny', 'x\n1,0\n"two"\nlast'];
  const read = readDif(writeDif(createWorkbook({ sheets: [{ name: 'S', rows: [texts, ['last']] }] })));
  expect([...read.sheets[0]!.grid.cells()].map(([, , { value }]) => value)).toEqual([...texts, 'last']);
});
