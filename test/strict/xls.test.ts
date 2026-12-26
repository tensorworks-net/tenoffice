import { expect, it } from 'vitest';
import { readCfb, writeCfb, type CfbStream } from '../../src/core/package/cfb.ts';
import { createWorkbook } from '../../src/sheets/create.ts';
import { GridBuilder } from '../../src/sheets/grid.ts';
import { xls } from '../../src/sheets/xls/index.ts';
import { grammarOf } from './grammar.ts';
import { strictXls } from './xls.ts';

const grid = new GridBuilder();
grid.cell(0, 0, { value: 'A text' });
grid.cell(0, 1, { value: 2 });
grid.cell(40, 1, { formula: 'B1*2', value: 4 });
grid.cell(50, 0, { formula: 'A1:B1', array: 'A51:C51', value: 1 });
grid.cell(50, 1, { value: 77 });
const good = await xls.write!(createWorkbook({ sheets: [{ name: 'One', grid: grid.build() }, { name: 'Two' }] }));
// The same file with some bytes of the workbook changed: those that stand there now, and those that are to.
const changed = (before: readonly number[], after: readonly number[]): string[] => {
  const { entries, ...file } = readCfb(good), streams = [...entries].map(([own, entry]) => [own, (entry as CfbStream).read()] as const), data = streams.find(([own]) => own === 'Workbook')![1], at = Buffer.from(data).indexOf(Buffer.from(before));
  expect(at).toBeGreaterThanOrEqual(0);
  data.set(after, at);
  return strictXls(writeCfb({ ...file, entries: streams })).map(({ rule }) => rule);
};

it('goes by a grammar', () => {
  const grammar = grammarOf('SHEET = Start [Name] *2ROW 1*Window\n  (End / Stop)\nROW = Row *Cell');
  expect(grammar.mistakes('SHEET', ['Start', 'Row', 'Cell', 'Cell', 'Row', 'Window', 'Window', 'Stop'])).toEqual([]);
  expect(grammar.mistakes('SHEET', ['Start', 'Cell', 'Row', 'Row', 'Name', 'End'])).toEqual([{ at: 1, missing: ['Row'] }, { at: 3, missing: [] }, { at: 4, missing: [] }, { at: 5, missing: ['Window'] }]);
});
it('finds nothing in a good file', () => {
  expect(strictXls(good)).toEqual([]);
});
it('finds a record that is missing', () => {
  expect(changed([0x55, 0, 2, 0], [0x8d, 0, 2, 0])).toEqual(expect.arrayContaining(['Out of place in WORKSHEET: HideObj', 'Missing in WORKSHEET: DefColWidth']));
});
it('finds a cell with a look or a string that is not there', () => {
  expect(changed([0xfd, 0, 10, 0, 0, 0, 0, 0, 15, 0, 0], [0xfd, 0, 10, 0, 0, 0, 0, 0, 99, 0, 7])).toEqual(['A look is not there, or that of a style: a cell', 'A cell has a string that there is not']);
});
it('finds a cell that lies in an array and has no part in it', () => {
  // The last formula record, that of C51, belongs to another cell, and then to no array.
  const last = [6, 0, 27, 0, 50, 0, 2, 0];
  expect(changed(last, [...last.slice(0, 6), 3, 0])).toEqual(expect.arrayContaining(['A cell of an array has no formula, or that of another']));
});
