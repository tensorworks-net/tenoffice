import { expect, it } from 'vitest';
import { readCfb, writeCfb, type CfbStream } from '../../src/core/package/cfb.ts';
import type { Block } from '../../src/core/text/text.ts';
import { createDocument } from '../../src/word/create.ts';
import { write } from '../../src/word/doc/write.ts';
import type { Table, TableCell } from '../../src/word/model.ts';
import { strictFile } from './doc.ts';

const paragraph = (text: string, props = {}): Block => ({ type: 'paragraph', props, content: [{ text, props: { size: 30 } }] });
const cell = (text: string): TableCell => ({ props: {}, content: { blocks: [paragraph(text)] } });
const table: Table = { type: 'table', block: true, props: {}, columns: [100, 100], rows: [{ props: {}, cells: [cell('a'), cell('b')] }] };
const good = write(createDocument({ blocks: [paragraph('One', { indentStart: 20 }), table, paragraph('Two')] }));
// The same file with some bytes of a stream changed: those that stand there now, and those that are to.
const changed = (name: string, before: readonly number[], after: readonly number[]): string[] => {
  const { entries, ...file } = readCfb(good), streams = [...entries].map(([own, entry]) => [own, (entry as CfbStream).read()] as const), data = streams.find(([own]) => own === name)![1], at = Buffer.from(data).indexOf(Buffer.from(before));
  expect(at).toBeGreaterThanOrEqual(0);
  data.set(after, at);
  return strictFile(writeCfb({ ...file, entries: streams })).map(({ rule }) => rule);
};

it('finds nothing in a good file', () => {
  expect(strictFile(good)).toEqual([]);
});
it('finds a value that is not allowed', () => {
  expect(changed('WordDocument', [0x43, 0x4a, 60, 0], [0x43, 0x4a, 0xff, 0x7f])).toEqual(['A modification has a value that it may not have']);
});
it('finds a cell without its mark', () => {
  expect(changed('WordDocument', [0x62, 0, 7, 0], [0x62, 0, 0x62, 0])).toEqual(expect.arrayContaining(['A paragraph ends without a mark', 'A row has another number of cells than its mark defines']));
});
it('finds pieces that do not add up to the text', () => {
  expect(changed('1Table', [2, 16, 0, 0, 0, 0, 0, 0, 0, 13], [2, 16, 0, 0, 0, 0, 0, 0, 0, 12])).toContain('The pieces do not add up to the text');
});
it('finds a stream that is longer than its sectors', () => {
  const file = good.slice(), size = Buffer.from(file).indexOf(Buffer.from('\x05SummaryInformation', 'utf16le')) + 120, view = new DataView(file.buffer);
  view.setUint32(size, view.getUint32(size, true) + 64, true);
  expect(strictFile(file).map(({ rule }) => rule)).toEqual(['A stream does not have as many small sectors as it needs']);
});
