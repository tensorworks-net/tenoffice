// A long Word document for what measures time, always the same: headings, lists, notes, tables and page numbers.
import { embedded, paragraph, richText, run, type Block } from '../src/core/text/text.ts';
import type { WordDocument } from '../src/word/model.ts';

const WORDS = 'the of and layout page section when lines are broken between two columns a paragraph has more words than its width allows'
  .split(' ');
let seed = 1;
const random = (below: number): number => (seed = (seed * 16807) % 2147483647) % below;
export const words = (count: number): string => Array.from({ length: count }, () => WORDS[random(WORDS.length)]).join(' ');

const cell = (text: string) => ({ props: {}, content: richText(text) });
export const table = (rows: number) => ({
  type: 'table', block: true, columns: [150, 150, 150], props: { borders: { insideHorizontal: { style: 'single', width: 0.5 } } },
  rows: Array.from({ length: rows }, () => ({ props: {}, cells: [cell(words(3)), cell(words(8)), cell(words(15))] })),
}) as unknown as Block;
const note = () => embedded({ type: 'footnote', content: richText(words(12)) } as never);
const field = (instruction: string) => [embedded({ type: 'fieldStart', id: instruction, instruction } as never), run('1'),
  embedded({ type: 'fieldEnd', id: instruction } as never)];

// With `manyTables` half of it is tables, and no page is without one.
export function book(pages: number, { manyTables = false }: { readonly manyTables?: boolean } = {}): WordDocument {
  const blocks: Block[] = [];
  for (let i = 0; i < pages * (manyTables ? 3 : 6); i++) {
    if (i % 25 === 0) blocks.push(paragraph(words(4), { outlineLevel: 0, keepWithNext: true, spaceBefore: 12, spaceAfter: 6 }));
    if (manyTables ? i % 2 : i % 40 === 7) blocks.push(table(8));
    const list = i % 9 < 3 ? { list: { id: '1', level: 0 } } : {};
    blocks.push(paragraph([run(words(40 + random(60))), run(words(5), { bold: true }), ...(i % 17 === 0 ? [note()] : []),
      run(` ${words(20)}`)], { align: 'justify', spaceAfter: 8, ...list }));
  }
  return {
    kind: 'word', body: richText(blocks),
    headers: { f: richText([paragraph([...field('PAGE'), run(' of '), ...field('NUMPAGES')])]) }, styles: {}, comments: {},
    theme: {}, media: {}, properties: {},
    listDefinitions: { d: { levels: [{ format: 'decimal', text: '%1.' }] } }, lists: { 1: { definition: 'd' } },
    defaults: { character: { size: 11, font: { latin: 'Carlito' } }, paragraph: {} },
    settings: { defaultTabSize: 36, compatibility: { compatibilityMode: '15' } },
    section: { width: 595, height: 842, marginTop: 72, marginBottom: 72, marginLeft: 72, marginRight: 72, headerDistance: 36,
      footerDistance: 36, footers: { default: 'f' } },
  } as unknown as WordDocument;
}
