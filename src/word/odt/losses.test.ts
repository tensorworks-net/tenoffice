import { expect, test } from 'vitest';
import { paragraph, run, type Block, type Embed } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { SectionProps, WordDocument } from '../model.ts';
import { read } from './read.ts';
import { write } from './write.ts';

const told = async (document: WordDocument): Promise<readonly string[]> => {
  const messages: string[] = [];
  await write(document, { kind: 'text', flat: false }, { onWarning: ({ message }) => { messages.push(message); } });
  return messages;
};
const SECTION = createDocument('').section;
const withBlocks = (...blocks: Block[]): WordDocument => createDocument(blocks);
const withSection = (more: Partial<SectionProps>, others: object = {}): WordDocument => createDocument('a', { section: { ...SECTION, ...more }, ...others });
const revision = { id: '1', author: 'a' };

test('a usual document loses nothing', async () => {
  expect(await told(createDocument('a\nb'))).toEqual([]);
  expect(await told(withSection({ headers: { default: 'h' }, verticalAlign: 'top', footnotes: { format: 'decimal' } }, { headers: { h: { blocks: [paragraph('a')] } } }))).toEqual([]);
});

test('what the format has no word for is told, each kind once', async () => {
  const { settings } = createDocument(''), cases: readonly (readonly [WordDocument, RegExp])[] = [
    [createDocument('a', { settings: { ...settings, protection: { type: 'forms', enforced: true } } }), /protection/],
    [createDocument('a', { background: { rgb: 'FF0000' } }), /on the web only/],
    [withSection({ headers: { default: 'h', first: 'f' } }, { headers: { h: { blocks: [paragraph('a')] }, f: { blocks: [paragraph('b')] } } }), /switched off/],
    [withSection({ verticalAlign: 'center' }), /in the middle/],
    [withBlocks(paragraph([run('a', { ligatures: 'historical' })]), paragraph([run('b', { stylisticSets: [1] })])), /stylistic sets/],
    [withBlocks(paragraph([run('a', { movedTo: revision })])), /moved/],
    [withBlocks(paragraph('a', { borderBar: { style: 'single', width: 1 } })), /Lines beside paragraphs/],
    [withBlocks(paragraph([{ embed: { type: 'positionedTab', align: 'right', relativeTo: 'margin' } as Embed, props: {} }])), /Tabs that align/],
    [withBlocks({ type: 'controlStart', block: true, kind: 'richText' } as Block, paragraph('a'), { type: 'controlEnd', block: true } as Block), /whole paragraphs/],
    [withBlocks({ type: 'table', block: true, props: {}, columns: [100], rows: [{ props: { inserted: revision }, cells: [{ props: {}, content: { blocks: [paragraph('a')] } }] }] } as Block, paragraph('')), /tracked as inserted/],
  ];
  for (const [document, message] of cases) expect(await told(document), String(message)).toEqual([expect.stringMatching(message)]);
});

test('a section that begins in the middle of a page cannot have headers of its own on the next one', async () => { // 0667-docx.docx
  const headers = Object.fromEntries(['a', 'b'].map((id) => [id, { blocks: [paragraph(id)] }])), first = { ...SECTION, headers: { default: 'a' } };
  const of = (more: Partial<SectionProps>) => createDocument([paragraph('one', { section: first } as object), paragraph('two')], { section: { ...SECTION, start: 'continuous', ...more }, headers });
  expect(await told(of({ headers: { default: 'b' } }))).toEqual([expect.stringMatching(/in the middle of a page/)]);
  expect(await told(of({}))).toEqual([]);
});

test('text below notes that go on is written, without its looks', async () => {
  const document = createDocument('a', { noteSeparators: { footnote: { notice: { blocks: [paragraph([run('goes ', { bold: true }), run('on')])] } } } });
  expect((await read(await write(document, { kind: 'text', flat: false }))).noteSeparators).toEqual({ footnote: { notice: { blocks: [paragraph('goes on')] } } });
});

test('a background that Word has on the web only is not written', async () => {
  const again = async (showBackground: boolean): Promise<WordDocument> => read(await write(createDocument('a', { background: { rgb: 'FF0000' }, settings: { showBackground } }), { kind: 'text', flat: false }));
  expect([(await again(true)).background, (await again(false)).background]).toEqual([{ rgb: 'FF0000' }, undefined]);
});
