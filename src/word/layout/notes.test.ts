import { expect, test } from 'vitest';
import { embedded, paragraph, richText, run, type Block } from '../../core/text/text.ts';
import type { Note } from '../model.ts';
import { bodiesOf, lay, linesOf, SECTION, wordDocument, type Parts } from './testing.ts';

const note = (content: string, type: Note['type'] = 'footnote'): Note =>
  ({ type, content: richText([paragraph([embedded({ type: 'noteMark' } as never), run(` ${content}`)])]) }) as Note;
const withNote = (text: string, ...notes: Note[]): Block => paragraph([run(text), ...notes.map((one) => embedded(one))]);
const pages = (blocks: readonly Block[], parts?: Parts) => {
  const layout = lay(wordDocument(blocks, parts));
  return bodiesOf(layout).map((body, i) =>
    ({ body: body.map((line) => line.replace(/^\S+ /, '')), notes: layout.pages[i]!.notes.flatMap(({ content }) => linesOf(content)) }));
};
const lines = (count: number): string => Array.from({ length: count }, (_, i) => `l${i}`).join('\v');

test('a footnote is at the bottom of the page its reference is on, with its number', () => {
  const [page, ...rest] = pages([withNote('text', note('first')), paragraph('more')]);
  expect(rest).toEqual([]);
  expect(page!.body).toEqual(['text1', 'more']);
  expect(page!.notes).toEqual(['10,100 1 first']);
});

test('the space after the last footnote takes no room at the bottom of the page, that between two does', () => {
  const spaced = { type: 'footnote', content: richText([paragraph('n', { spaceAfter: 6 })]) } as Note;
  const [page, ...rest] = pages([paragraph(lines(5)), withNote('ref', spaced, spaced)]);
  expect(rest).toEqual([]);
  expect(page!.notes).toEqual(['10,84 n', '10,100 n']);
});

test('a line goes to the next page if there is no room for its note', () => {
  const result = pages([paragraph(lines(8), { widowControl: false }), withNote('ref', note('n'))]);
  expect(result.map(({ body, notes }) => [body.length, notes.length])).toEqual([[8, 0], [1, 1]]);
});

test('a long footnote goes on on the next page', () => {
  const long = Array.from({ length: 12 }, (_, i) => `w${i}`).join('\v');
  const result = pages([withNote('ref', note(long)), paragraph('next')]);
  expect(result.length).toBe(2);
  expect(result.flatMap(({ notes }) => notes).length).toBe(12);
  expect(result[0]!.body[0]).toBe('ref1');
});

test('notes counted anew on every page', () => {
  const result = pages([withNote('a', note('x')), withNote('b', note('y')), paragraph('', { pageBreakBefore: true }),
    withNote('c', note('z'))], { section: { footnotes: { restart: 'page' } } });
  expect(result.map(({ body }) => body.filter(Boolean))).toEqual([['a1', 'b2'], ['c1']].map((page) => expect.arrayContaining(page)));
});

test('endnotes come after the text, in small Roman numbers', () => {
  const [page] = pages([withNote('a', note('x', 'endnote')), withNote('b', note('y', 'endnote'))]);
  expect(page!.body).toEqual(['ai', 'bii']);
  expect(page!.notes).toEqual(['10,40 i x', '10,50 ii y']);
});

test('more notes than pages can hold come to an end', () => {
  const many = Array.from({ length: 30 }, (_, i) => note(`n${i}`));
  const result = pages([withNote('all', ...many)]);
  expect(result.flatMap(({ notes }) => notes).length).toBe(30);
});

const tableWith = (...cells: Block[][]): Block =>
  ({ type: 'table', block: true, columns: [50, 50], props: { layout: 'fixed', cellMargins: { start: 0, end: 0 } },
  rows: [{ props: {}, cells: cells.map((blocks) => ({ props: {}, content: richText(blocks) })) }] }) as unknown as Block;

test('a footnote in a table, where a path leads to it', () => {
  const layout = lay(wordDocument([paragraph('a'), tableWith([paragraph('b')], [paragraph('c'), withNote('d', note('n'))]),
    paragraph('')])), [placed] = layout.pages[0]!.notes;
  expect(linesOf(placed!.content)).toEqual(['10,100 1 n']);
  expect(placed!.place).toEqual({ block: 1, path: [0, 'rows', 0, 'cells', 1, 'content', 3] });
});

test('footnotes stand below their column', () => {
  const layout = lay(wordDocument([withNote('a', note('left')), paragraph('\x0eb'), withNote('c', note('right'))],
    { section: { columns: { count: 2, gap: 20 } } }));
  expect(layout.pages[0]!.notes.flatMap(({ content }) => linesOf(content))).toEqual(['10,100 1 left', '70,100 2 right']);
});

test('endnotes after each section, numbered anew', () => {
  const section = { ...SECTION, endnotes: { restart: 'section' } } as const,
    own = { endnotes: { position: 'sectionEnd', format: 'decimal' } } as const;
  const layout = lay(wordDocument([withNote('a', note('x', 'endnote')), paragraph('', { section }),
    withNote('b', note('y', 'endnote'))], { settings: own, section: { endnotes: { restart: 'section' } } }));
  expect(layout.pages.map(({ notes }) =>
    notes.flatMap(({ content }) => linesOf(content).map((line) => line.replace(/^\S+ /, ''))))).toEqual([['1 x'], ['1 y']]);
});

test('a document may have text of its own between text and notes', () => {
  const layout = lay(wordDocument([withNote('a', note('x'))],
    { noteSeparators: { footnote: { first: richText([paragraph('Notes'), paragraph('below')]) } } }));
  expect(layout.pages[0]!.separators.flatMap((story) => linesOf(story))).toEqual(['10,80 Notes', '10,90 below']);
});

test('a mark of its own, which is not counted', () => {
  const [page] = pages([withNote('a', { ...note('x'), mark: '*' } as Note), withNote('b', note('y'))]);
  expect(page).toMatchObject({ body: ['a*', 'b1'], notes: ['10,90 * x', '10,100 1 y'] });
});

test('a note of two lines is not parted: it goes to the next page whole, its reference stays', () => {
  const result = pages([paragraph(lines(7), { widowControl: false }), withNote('ref', note('one\vtwo')), paragraph('next')]);
  expect(result).toMatchObject([{ body: [...Array(7).fill(expect.anything()), 'ref1'], notes: [] },
    { body: ['next'], notes: ['10,90 1 one', '10,100 two'] }]);
});

test('below notes that go on there may be a notice', () => {
  const long = Array.from({ length: 12 }, (_, i) => `w${i}`).join('\v');
  const layout = lay(wordDocument([withNote('ref', note(long))], { noteSeparators: { footnote: { notice: richText('turn over') } } }));
  const [first, second] = layout.pages.map(({ separators, notes }) =>
    ({ above: separators.flatMap((story) => linesOf(story)), notes: notes.flatMap(({ content }) => linesOf(content)) }));
  expect(first!.above.at(-1)).toBe('10,100 turn over');
  expect(first!.notes.at(-1)).toMatch(/^10,90 /);
  expect(second!.above.join()).not.toContain('turn over');
  expect(first!.notes.length + second!.notes.length).toBe(12);
});

test('and below endnotes', () => {
  const long = Array.from({ length: 12 }, (_, i) => `w${i}`).join('\v'), notice = { endnote: { notice: richText('turn over') } };
  const pagesOf = (content: string) =>
    lay(wordDocument([withNote('ref', note(content, 'endnote'))], { noteSeparators: notice })).pages.map(({ separators }) =>
    separators.flatMap((story) => linesOf(story)).at(-1));
  expect(pagesOf(long)).toEqual(['10,100 turn over', expect.not.stringContaining('turn')]);
  expect(pagesOf('short')).toEqual([expect.not.stringContaining('turn')]);
});

test('when a note goes, those after it get other numbers, in tables too', () => {
  const cell = { props: {}, content: { blocks: [withNote('cell', note('third'))] } };
  const table = { type: 'table', block: true, columns: [60], props: { layout: 'fixed', cellMargins: { start: 0, end: 0 } }, rows: [{ props: {}, cells: [cell] }] };
  const blocks = [withNote('a', note('first')), withNote('b', note('second')), table as unknown as Block, paragraph('')];
  const layout = lay(wordDocument(blocks)), after = layout.update({ ...layout.document, body: { blocks: blocks.slice(1) } }).finish();
  const texts = ({ pages: [page] }: typeof layout) => [...page!.bands[0]!.columns.flatMap((column) => linesOf(column)),
    ...page!.notes.flatMap(({ content }) => linesOf(content))].map((line) => line.replace(/^\S+ ?/, ''));
  expect(texts(layout)).toEqual(['a1', 'b2', 'cell3', '', '1 first', '2 second', '3 third']);
  expect(texts(after)).toEqual(['b1', 'cell2', '', '1 second', '2 third']);
});

test('and it is gone from the notes at the end, also when those have a stretch of their own', () => {
  const blocks = Array.from({ length: 102 }, (_, i) => withNote(`p${i}`, note(`n${i}`, 'endnote')));
  const layout = lay(wordDocument(blocks), { pageless: { width: 100 } }), after = layout.update({ ...layout.document, body: { blocks: blocks.slice(1) } }).finish();
  const first = ({ pages }: typeof layout) => pages.map(({ notes: [own] }) => (own ? linesOf(own.content)[0]!.replace(/^\S+ /, '') : ''));
  expect([first(layout), first(after)].map((stretches) => stretches.slice(0, 2))).toEqual([['', 'i n0'], ['', 'i n1']]);
});
