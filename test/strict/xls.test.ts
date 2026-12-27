import { expect, it } from 'vitest';
import { RecordWriter } from '../../src/core/ole/biff/records.ts';
import { readCfb, writeCfb, type CfbStream } from '../../src/core/package/cfb.ts';
import { createWorkbook } from '../../src/sheets/create.ts';
import { GridBuilder } from '../../src/sheets/grid.ts';
import { xls } from '../../src/sheets/xls/index.ts';
import { keptRecords, partName } from '../../src/sheets/xls/kept.ts';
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
const changed = (before: readonly number[], after: readonly number[], of = good): string[] => {
  const { entries, ...file } = readCfb(of), streams = [...entries].map(([own, entry]) => [own, (entry as CfbStream).read()] as const), data = streams.find(([own]) => own === 'Workbook')![1], at = Buffer.from(data).indexOf(Buffer.from(before));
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
it('accepts paired printer settings in an Excel custom view but still requires its end', async () => {
  const book = createWorkbook({ sheets: [{ name: 'One' }] }), part = partName('views', book.sheets[0]!.id);
  const view = async (first: number, end = true) => {
    const records = new RecordWriter();
    records.record(0x1aa, (out) => out.zeros(64));
    records.record(0x4d, (out) => out.u16(first));
    records.record(0x4d, (out) => out.u16(1).zeros(120));
    if (end) records.record(0x1ab, (out) => out.u16(1));
    const kept = { format: 'xls', parts: { [part]: keptRecords(records.out.copy()) } };
    return strictXls(await xls.write!({ ...book, kept })).map(({ rule }) => rule);
  };
  for (const first of [0x11, 0x13, 0x1003]) expect(await view(first)).toEqual([]);
  expect(await view(0x13, false)).toContain('Missing in WORKSHEET: UserSViewEnd');
  expect(await view(0)).not.toEqual([]);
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
it('finds what Excel refuses though the specification allows it', async () => {
  const icons = { type: 'icons', set: '3Arrows', thresholds: [0, 33, 67].map((value) => ({ type: 'percent' as const, value: String(value) })) } as const;
  const file = await xls.write!(createWorkbook({
    tableStyles: { Own: { parts: { headerRow: { format: { font: { bold: true } } } } } },
    sheets: [{
      name: 'One', rows: [['Name', 'Count'], ['a', 1], ['b', 2]], conditions: [{ ranges: 'B2:B3', rule: icons }],
      filter: { range: 'A1:B3', columns: { 1: { type: 'dynamic', kind: 'aboveAverage' } } }, charts: [{ kind: 'pie', data: 'A1:B3', at: 'E1:L16' }],
    }],
  }));
  const rules = (before: readonly number[], after: readonly number[]): string[] => changed(before, after, file);
  expect(strictXls(file)).toEqual([]);
  expect(rules([1, 0x0f, 0, 0x33, 0x10], [1, 0x0d, 0, 0x33, 0x10])).toEqual(['A legend lacks its second bit, and Excel does not open the file']);
  const head = [0x8d, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  expect(rules([...head, 3], [...head, 2])).toEqual([expect.stringContaining('lacks the first bit')]);
  expect(rules([0, 0, 0, 3, 0, 0, 4], [0, 0, 0, 5, 0, 0, 4])).toContain('A rule has another number of icons than its set');
  expect(rules([0x13, 0, 0xee, 0x1f, 0, 0, 0, 0, 0, 0, 1, 3], [0x13, 0, 0xee, 0x1f, 0, 0, 0, 0, 0, 0, 1, 8])).toEqual(['A list is of a kind that Excel does not know']);
  expect(rules([0x9e, 0, 24, 0, 1, 0], [0x9e, 0, 24, 0, 0, 0])).toEqual(['A filter of a later kind has no old record in front, and Excel leaves it out']);
});
