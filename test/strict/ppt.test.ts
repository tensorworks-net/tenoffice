import { expect, it } from 'vitest';
import { readCfb, writeCfb, type CfbStream } from '../../src/core/package/cfb.ts';
import { paragraph, richText, run } from '../../src/core/text/text.ts';
import { createPresentation } from '../../src/slides/create.ts';
import { ppt } from '../../src/slides/ppt/index.ts';
import { strictFile } from './ppt.ts';

const blank = createPresentation(), [slide] = blank.slides, frame = { x: 72, y: 72, width: 144, height: 72 };
const good = await ppt.write!({ ...blank, slides: [{ ...slide!, shapes: [{ type: 'shape', id: '2', textBox: true, frame, geometry: { preset: 'rect' }, text: richText('Seven') }] }] });
// The rules that a file breaks in which some bytes of the main stream are others: those that stand there now, and
// those that are to.
const changed = (before: readonly number[], after: readonly number[], stream = 'PowerPoint Document'): string[] => {
  const { entries, ...file } = readCfb(good), streams = [...entries].map(([name, entry]) => [name, (entry as CfbStream).read()] as const), data = streams.find(([name]) => name === stream)![1];
  const at = Buffer.from(data).indexOf(Uint8Array.from(before));
  expect(at).toBeGreaterThanOrEqual(0);
  data.set(after, at);
  return strictFile(writeCfb({ ...file, entries: streams })).map(({ rule }) => rule);
};
const letters = (text: string): number[] => [...text].flatMap((letter) => [letter.charCodeAt(0)]);

it('finds nothing in a good file', () => {
  expect(strictFile(good)).toEqual([]);
});
it('finds a stream that is missing, and one that begins otherwise', () => {
  const { entries, ...file } = readCfb(good), streams = [...entries].map(([name, entry]) => [name, (entry as CfbStream).read()] as const);
  expect(strictFile(writeCfb({ ...file, entries: streams.filter(([name]) => name !== 'Current User') }))).toEqual([{ rule: 'A stream is missing', detail: 'Current User' }]);
  expect(changed([0x5f, 0xc0, 0x91, 0xe3], [0, 0, 0, 0], 'Current User')).toEqual(['The stream of the current user has another beginning']);
});
it('finds formats and languages that do not add up to their text', () => {
  // The text becomes one letter longer than it says, and so the record after it begins too early.
  expect(changed([0xa8, 0x0f, 5, 0, 0, 0, ...letters('Seven')], [0xa8, 0x0f, 4, 0, 0, 0, ...letters('Seven')])).toContain('A record is longer than what it is in');
  expect(changed([0xaa, 0x0f, 8, 0, 0, 0, 6, 0, 0, 0], [0xaa, 0x0f, 8, 0, 0, 0, 5, 0, 0, 0])).toContain('The languages of a text do not add up to it');
});
it('finds text that says of itself that it is not bold where nothing is', async () => {
  const text = richText([paragraph([run('Seven', { bold: true })])]), data = await ppt.write!({ ...blank, slides: [{ ...slide!, shapes: [{ type: 'shape', id: '2', textBox: true, frame, geometry: { preset: 'rect' }, text }] }] });
  expect(strictFile(data)).toEqual([]);
  const { entries, ...file } = readCfb(data), streams = [...entries].map(([name, entry]) => [name, (entry as CfbStream).read()] as const), main = streams.find(([name]) => name === 'PowerPoint Document')![1];
  main[Buffer.from(main).indexOf(Uint8Array.of(5, 0, 0, 0, 1, 0, 0, 0, 1, 0)) + 8] = 0; // five characters say something of being bold, and that is now no
  expect(strictFile(writeCfb({ ...file, entries: streams })).map(({ rule }) => rule)).toEqual(['A text says that it is bold or italic, or not, as its style does']);
});
it('finds a slide whose master is not there', () => {
  // The head of the slide: how it is arranged, its eight places, and its master.
  const { entries } = readCfb(good), data = (entries.get('PowerPoint Document') as CfbStream).read(), at = Buffer.from(data).lastIndexOf(Uint8Array.of(2, 0, 0xef, 3, 24, 0, 0, 0)), head = [...data.subarray(at, at + 32)];
  expect(changed(head, head.with(20, 77))).toContain('The master of a slide is not there');
});
it('finds DrawingML that does not say of what it is the newer version', async () => {
  const glow = { glow: { radius: 5, color: { theme: 'accent3' } } } as const, data = await ppt.write!({ ...blank, slides: [{ ...slide!, shapes: [{ type: 'shape', id: '2', frame, geometry: { preset: 'rect' }, effects: glow }] }] });
  expect(strictFile(data)).toEqual([]);
  const { entries, ...file } = readCfb(data), streams = [...entries].map(([name, entry]) => [name, (entry as CfbStream).read()] as const), main = streams.find(([name]) => name === 'PowerPoint Document')![1];
  // Another name in both places where the package has it.
  for (let at = Buffer.from(main).indexOf('drs/downrev.xml'); at >= 0; at = Buffer.from(main).indexOf('drs/downrev.xml')) main.set(new TextEncoder().encode('drs/unknown.xml'), at);
  expect(strictFile(writeCfb({ ...file, entries: streams })).map(({ rule }) => rule)).toEqual(['The DrawingML beside a shape does not say whether the older shape was changed']);
});
