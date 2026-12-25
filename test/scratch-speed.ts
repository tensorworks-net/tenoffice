// Scratch: how long a document of 10,000 paragraphs takes. Not to be kept.
import { apply } from '../src/core/document/op.ts';
import { embedded, isParagraph, paragraph, run, type Block, type Paragraph } from '../src/core/text/text.ts';
import { createDocument } from '../src/word/create.ts';
import { docx } from '../src/word/docx/index.ts';
import { labelsOf, resolveParagraph, resolveRun } from '../src/word/resolve/index.ts';
import { updateFields } from '../src/word/fields/index.ts';
import type { WordDocument } from '../src/word/model.ts';
const time = async <T>(what: string, work: () => T | Promise<T>): Promise<T> => { const start = performance.now(), result = await work(); console.log(what, Math.round(performance.now() - start), 'ms'); return result; };
const field = (instruction: string) => [embedded({ type: 'fieldStart', instruction } as never), run('1'), embedded({ type: 'fieldEnd' })];
const blocks: Block[] = Array.from({ length: 10_000 }, (_, i) => (i % 20 === 0
  ? paragraph(`Heading ${i}`, { style: 'Heading1' })
  : paragraph([run(`Paragraph ${i} with some words `), run('that are bold', { bold: true }), run(' and some that are not, to fill a line or two of the page with. '), ...(i % 10 === 1 ? field('SEQ Figure') : [])], i % 3 ? {} : { list: { id: '1', level: i % 2 } })));
const document = createDocument(blocks, { listDefinitions: { 0: { levels: [{ start: 1, format: 'decimal', text: '%1.' }, { start: 1, format: 'lowerLetter', text: '%1.%2' }] } }, lists: { 1: { definition: '0' } } });
const resolveAll = (document: WordDocument): number => { let n = 0; for (const block of document.body.blocks) if (isParagraph(block)) { const p = resolveParagraph(document, (block as Paragraph).props); for (const { props } of block.content) n += resolveRun(document, props, p).style ? 1 : 0; } return n; };
for (let round = 0; round < 2; round++) {
  const data = await time('write', () => docx.write!(document));
  console.log(data.length, 'bytes');
  const read = await time('read', () => docx.read!(data));
  await time('resolve all', () => resolveAll(read));
  await time('labels', () => labelsOf(read, read.body));
  const edited = await time('edit', () => apply(read, { path: ['body'], delta: [{ retain: 5 }, { insert: 'x' }] } as never));
  await time('resolve all again', () => resolveAll(edited));
  await time('labels again', () => labelsOf(edited, edited.body));
  await time('update fields', () => updateFields(edited));
}
