import { expect, it } from 'vitest';
import { readCfb, writeCfb, type CfbStream } from '../../src/core/package/cfb.ts';
import { createDocument } from '../../src/word/create.ts';
import { write } from '../../src/word/doc/write.ts';
import { strictFile } from './doc.ts';

const paragraph = (text: string, props = {}) => ({ type: 'paragraph' as const, props, content: [{ text, props: { size: 30 } }] });
const cell = (text: string) => ({ props: {}, content: { blocks: [paragraph(text)] } });
const good = write(createDocument({ blocks: [paragraph('One', { indentStart: 20 }), { type: 'table', props: {}, columns: [100, 100], rows: [{ props: {}, cells: [cell('a'), cell('b')] }] }, paragraph('Two')] }));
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
