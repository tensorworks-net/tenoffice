// The sums are those of files that Excel itself saved, for records like these.
import { expect, test } from 'vitest';
import { bytesOf } from '../biff/bytes.ts';
import { Records, RecordWriter } from '../biff/records.ts';
import { writeShort } from '../biff/text.ts';
import { richChecksum, shapeChecksum, textChecksum } from './checksums.ts';
import { MARKER } from './newer.ts';
import { C, ChartTree, type Node } from './records.ts';
import type { Write } from './testing.ts';

function nodeOf(type: number, write: Write, ...inside: readonly (readonly [type: number, write: Write])[]): Node {
  const records = new RecordWriter(), tree = new ChartTree();
  records.record(type, (out) => { write(out); });
  records.record(C.Begin);
  for (const [one, writeOne] of inside) records.record(one, (out) => { writeOne(out); });
  for (const all = new Records(records.out.done); all.move();) tree.read(all);
  return tree.root.children[0]!;
}

test('a marker counts with its inner color first', () => {
  const node = nodeOf(C.DataFormat, (out) => out.zeros(8),
    [C.AreaFormat, (out) => out.u32(0).u32(0).u16(1).u16(0).u16(0x4d).u16(0x4d)],
    [C.MarkerFormat, (out) => out.u32(0).u32(0x996666).u16(2).u16(0).u16(8).u16(54).u32(140)]);
  expect(shapeChecksum(node, MARKER)).toBe(0x18a9727b);
});

test('text counts with how it is placed, but for that of a legend or the whole chart', () => {
  const font = bytesOf((out) => writeShort(out.u16(200).u16(0).u16(8).u16(400).u16(0).u8(0).u8(2).u8(0).u8(0), 'Calibri'));
  const axis = (flags: number) => nodeOf(C.Axis, (out) => out.zeros(18), [C.Tick, (out) => out.u8(2).u8(0).u8(3).u8(1).zeros(20).u16(flags).u16(8).u16(0)]);
  const text = nodeOf(C.Text, (out) => out.u8(2).u8(2).u16(1).zeros(20).u16(0x30).u16(8).u16(0).u16(0));
  expect([undefined, axis(0x20), axis(0), text].map((node) => textChecksum(node, [font, 0]))).toEqual([0xb06202f9, 0xb06202f9, 0xb030bcbf, 0xb0303415]);
});

test('text that was typed in counts with the font of each part', () => {
  const font = (height: number, flags: number, weight: number, family = 0) => bytesOf((out) =>
    writeShort(out.u16(height).u16(flags).u16(8).u16(weight).u16(0).u8(0).u8(family).u8(0).u8(0), 'Calibri'));
  const fonts = new Map([[0, font(220, 0, 400, 2)], [29, font(200, 1, 700)], [39, font(220, 0, 400)], [40, font(200, 3, 700)]]);
  const title = nodeOf(C.Text, (out) => out.u8(2).u8(2).u16(1).zeros(20).u16(0x200).u16(0x4d).u16(10).u16(90),
    [C.FontX, (out) => out.u16(39)],
    [C.AlRuns, (out) => out.u16(3).u16(0).u16(29).u16(15).u16(40).u16(20).u16(0)],
    [C.SeriesText, (out) => writeShort(out.u16(0), 'Primary Y Axis Title')],
    [C.ObjectLink, (out) => out.u16(2).u32(0)]);
  expect(richChecksum(title, (number) => [fonts.get(number)!, number === 40 ? 0x0000ff : 0])).toBe(2816208483);
});
