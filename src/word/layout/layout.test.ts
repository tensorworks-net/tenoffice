import { expect, test } from 'vitest';
import { embedded, isParagraph, paragraph, richText, run, type Block } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';
import type { WordLayout } from './layout.ts';
import { bodiesOf, lay, linesOf, wordDocument, type Parts } from './testing.ts';

const field = (instruction: string, shown: string) => [embedded({ type: 'fieldStart', id: 'f', instruction } as never),
  run(shown), embedded({ type: 'fieldEnd', id: 'f' } as never)];
const book = (count: number, parts?: Parts): WordDocument =>
  wordDocument(Array.from({ length: count }, (_, i) => paragraph(`Paragraph ${i} with some words in it`, i % 7 ? {}
  : { spaceBefore: 5 })), parts);
const replaced = (document: WordDocument, change: (blocks: Block[]) => void): WordDocument => {
  const blocks = [...document.body.blocks];
  change(blocks);
  return { ...document, body: richText(blocks) };
};
const seen = (layout: WordLayout) =>
  layout.pages.map((page) => ({ index: page.index, start: page.start, next: page.next, reach: page.reach,
  lines: bodiesOf(layout)[page.index] }));
const typed = (index: number, text: string) => (blocks: Block[]) => {
  const block = blocks[index]!;
  if (isParagraph(block)) blocks[index] = { ...block, content: [run(text)] };
};

test('pages are made when they are asked for', () => {
  const layout = lay(book(1));
  expect(layout.complete).toBe(true);
  const fresh = lay(book(60)).withOptions({});
  expect(fresh.pageAt(1)!.index).toBe(1);
  expect(fresh.pages.length).toBe(2);
  expect(fresh.pageAt(1000)).toBeUndefined();
});

test.each<[string, (blocks: Block[]) => void]>([
  ['a word', typed(30, 'Something shorter')],
  ['a paragraph that grows by a line', typed(30, 'Paragraph 30 is now a good deal longer than it has been before this was typed')],
  ['the first paragraph', typed(0, 'x')],
  ['the last paragraph', typed(99, 'x')],
  ['a new paragraph', (blocks) => blocks.splice(40, 0, paragraph('new'))],
  ['many new paragraphs', (blocks) => blocks.splice(40, 0, ...Array.from({ length: 12 }, () => paragraph('new')))],
  ['paragraphs taken out', (blocks) => blocks.splice(20, 5)],
  ['the rest taken out', (blocks) => blocks.splice(20)],
])('an edit gives the same as laying out anew: %s', (_, change) => {
  const before = book(100), after = replaced(before, change);
  expect(seen(lay(before).update(after).finish())).toEqual(seen(lay(after)));
});

test('pages that an edit does not reach are the same objects', () => {
  const before = book(100), layout = lay(before),
    next = layout.update(replaced(before, typed(50, 'Paragraph 50 with other words in it'))).finish();
  const kept = next.pages.filter((page, i) => page === layout.pages[i]).length;
  expect(next.pages.length).toBe(layout.pages.length);
  expect(kept).toBeGreaterThanOrEqual(layout.pages.length - 2);
});

test('a number that changes far below an edit is seen', () => {
  const definition = { levels: [{ format: 'decimal', text: '%1.' }] }, item = (text: string) =>
    paragraph(text, { list: { id: '1', level: 0 } });
  const before = wordDocument([item('a'), ...book(40).body.blocks, item('z')],
    { lists: { 1: { definition: 'd' } }, listDefinitions: { d: definition } });
  const after = replaced(before, (blocks) => blocks.splice(1, 0, item('b')));
  const labels = (layout: WordLayout) => bodiesOf(layout).flat().filter((line) => /\d\./.test(line.replace(/^\S+/, '')));
  expect(labels(lay(before).update(after).finish())).toEqual(labels(lay(after)));
  expect(labels(lay(after)).length).toBe(3);
});

test('page numbers, and how many pages there are', () => {
  const headers = { h: richText([paragraph([...field(' PAGE ', '9'), run(' of '), ...field(' NUMPAGES ', '9')])]) };
  const layout = lay(book(30, { headers, section: { headers: { default: 'h' } } }));
  const count = layout.pages.length;
  expect(count).toBeGreaterThan(2);
  expect(layout.pages.map((page) => linesOf(page.header!.content)[0])).toEqual(layout.pages.map((_, i) => `10,0 ${i + 1} of ${count}`));
});

test('the number of pages in the text follows an edit', () => {
  const before = replaced(book(30), (blocks) => { blocks[0] = paragraph(field('NUMPAGES', '?')); });
  const layout = lay(before), after = replaced(before, (blocks) => blocks.push(...book(30).body.blocks));
  const next = layout.update(after).finish();
  expect(bodiesOf(next)[0]![0]).toBe(`10,10 ${next.pages.length}`);
  expect(next.pages.length).toBeGreaterThan(layout.pages.length);
});

test('a header repeats the heading of the page, or the one before, also after that has been edited', () => {
  const styles = { H: { type: 'paragraph', name: 'heading 1' } } as const, heading = (text: string) => paragraph(text, { style: 'H' });
  const headers = { h: richText([paragraph(field(' STYLEREF "heading 1" ', 'old'))]) },
    filler = Array.from({ length: 12 }, () => paragraph('text'));
  const document = wordDocument([heading('One'), ...filler, heading('Two'), ...filler, ...filler, heading('Three'),
    paragraph('')], { styles, headers, section: { headers: { default: 'h' } } });
  const quoted = (layout: WordLayout) => layout.pages.map((page) => linesOf(page.header!.content)[0]!.split(' ')[1]);
  const layout = lay(document);
  expect(quoted(layout)).toEqual(['One', 'Two', 'Two', 'Three']);
  const edited = replaced(document, (blocks) => { blocks[13] = heading('New'); });
  expect(quoted(layout.update(edited).finish())).toEqual(['One', 'New', 'New', 'Three']);
});

test('page numbers with the number of the chapter, also after chapters have moved', () => {
  const styles = { H: { type: 'paragraph', name: 'heading 1' } } as const, listed = { list: { id: '1', level: 0 }, style: 'H',
    pageBreakBefore: true };
  const lists = { lists: { 1: { definition: 'a' } },
    listDefinitions: { a: { levels: [{ start: 1, format: 'upperLetter', text: 'Part %1.' }] } } };
  const section = { pageNumbers: { chapterStyle: 1, chapterSeparator: 'colon' } }, chapter = (text: string) => paragraph(text, listed);
  const document = wordDocument([paragraph('before'), chapter('x'), chapter('y')], { styles, section, ...lists }),
    numbers = (layout: WordLayout) => layout.pages.map(({ number }) => number.text);
  const layout = lay(document);
  expect(numbers(layout)).toEqual(['1', 'A:2', 'B:3']);
  const edited = replaced(document, (blocks) => { blocks[1] = paragraph('x', { pageBreakBefore: true }); });
  expect(numbers(layout.update(edited).finish())).toEqual(['1', '2', 'A:3']);
});

test('fields that number their paragraphs show it, though the document has no result for them', () => {
  const numbered = (text: string) => paragraph([...field(' AUTONUM ', ''), run(` ${text}`)]),
    document = wordDocument([numbered('a'), numbered('b')]), layout = lay(document);
  expect(bodiesOf(layout)[0]).toEqual(['10,10 1. a', '10,20 2. b']);
  expect(bodiesOf(layout.update(replaced(document, (blocks) =>
    blocks.unshift(numbered('new')))).finish())[0]).toEqual(['10,10 1. new', '10,20 2. a', '10,30 3. b']);
});
