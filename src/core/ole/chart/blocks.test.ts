import { expect, test } from 'vitest';
import { Records, RecordWriter } from '../biff/records.ts';
import { withBlocks } from './blocks.ts';
import { C } from './records.ts';

const LATER = C.ShapePropsStream, hex = (data: Uint8Array): string => Buffer.from(data).toString('hex');

// The blocks of a chart as [kind, context, first, second], or the kind alone where one ends.
function blocksOf(write: (records: RecordWriter) => void): unknown[] {
  const records = new RecordWriter(), found: unknown[] = [];
  write(records);
  for (const all = new Records(withBlocks(records.out.done)); all.move();) {
    const reader = all.reader();
    if (all.number === C.StartBlock) found.push([reader.skip(4).u16(), reader.u16(), reader.u16(), reader.u16()]);
    if (all.number === C.EndBlock) found.push(reader.skip(4).u16());
  }
  return found;
}
const node = (records: RecordWriter, type: number, values: readonly number[], inside: () => void): void => {
  records.record(type, (out) => { for (const value of values) out.u16(value); });
  records.record(C.Begin);
  inside();
  records.record(C.End);
};

test('what is newer stands in blocks that say what it belongs to, each begun when it is needed', () => {
  expect(blocksOf((records) => node(records, C.Chart, [], () => {
    node(records, C.Series, [], () => {});
    node(records, C.Series, [], () => node(records, C.DataFormat, [0xffff, 1, 1, 0], () => { records.record(LATER); records.record(LATER); }));
    node(records, C.AxisParent, [0], () => {
      node(records, C.Axis, [0], () => { records.record(C.ValueRange); records.record(LATER); });
      node(records, C.Axis, [1], () => records.record(LATER));
      node(records, C.Text, [], () => { node(records, C.Frame, [], () => records.record(LATER)); records.record(C.ObjectLink, (out) => out.u16(3).u16(0).u16(0)); });
    });
    node(records, C.Text, [], () => { records.record(C.ObjectLink, (out) => out.u16(4).u16(1).u16(2)); records.record(LATER); });
  }))).toEqual([
    [0x0d, 0, 0, 0], [0x0c, 0, 1, 0], [0x0e, 1, 0xffff, 0], 0x0e, 0x0c,
    [0, 0, 0, 0], [4, 0, 3, 0], 4, [4, 0, 1, 0], 4, [2, 4, 0, 0], [7, 0, 0, 0], 7, 2, 0,
    [2, 5, 2, 1], 2, 0x0d,
  ]);
});

test('nothing changes in a chart of old, and there are no blocks in an object', () => {
  const records = new RecordWriter();
  node(records, C.Chart, [], () => node(records, C.Frame, [0], () => records.record(C.LineFormat)));
  expect(hex(withBlocks(records.out.done))).toBe(hex(records.out.done));
  expect(blocksOf((all) => node(all, C.Chart, [], () => {
    all.record(0x854);
    node(all, C.Frame, [], () => all.record(LATER));
    all.record(0x855);
  }))).toEqual([[0x0d, 0, 0, 0], 0x0d]);
});
