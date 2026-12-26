import { expect, test } from 'vitest';
import { embeds, paragraph, plainText, type Paragraph } from '../../core/text/text.ts';
import type { Pagination } from '../fields/index.ts';
import type { FieldStart, WordDocument } from '../model.ts';
import { validate } from './check.ts';
import { coverPage, hasCover, setCoverPage } from './cover.ts';
import { insertFormula, insertMergeField } from './fields.ts';
import { insertAuthorities, insertContents, insertFigures, insertIndex, markCitation, markIndexEntry } from './references.ts';
import { at, document, done, shown, table } from './testing.ts';

const plain = (text: string): string => text.replace(/<[^>]*>/g, '');
const facts = { paginate: (): Pagination => ({ pages: 9, pageOf: () => ({ number: 3, text: '3', section: 1, sectionPages: 9 }) as never }) };
const fields = ({ body }: WordDocument): string[] => [...embeds(body)].flatMap(({ embed }) => (embed.type === 'fieldStart' ? [(embed as FieldStart).instruction] : []));

test('a table of contents', () => {
  const start = document([paragraph('One', { style: 'Heading1' }), paragraph('x'), paragraph('Two', { style: 'Heading2' })]);
  const after = done(start, insertContents(start, at(start, '|One'), { facts }));
  expect(plain(after.text).split('\n').filter(Boolean)).toEqual(['Contents', 'One\t3', 'Two\t3', 'One', 'x', 'Two']);
  expect(after.document.body.blocks.map((block) => (block as Paragraph).props?.style)).toEqual([undefined, 'TOCHeading', 'TOC1', 'TOC2', undefined, undefined, 'Heading1', undefined, 'Heading2']);
});

test('words are marked for the index, everywhere or here, and it lists them', () => {
  const start = document('A tree and a tree.\ntree: Oak\n\n');
  expect(fields(done(start, markIndexEntry(start, at(start, 'a [tree].'), { under: 'a "b"', bold: true })).document)).toEqual(['XE "a \\"b\\":tree" \\b']);
  const marked = done(start, markIndexEntry(start, at(start, 'A [tree]'), { everywhere: true }));
  expect(marked.text).toBe('A tree<fieldStart><fieldEnd> and a tree.\ntree<fieldStart><fieldEnd>: Oak\n\n');
  const list = done(marked.document, insertIndex(marked.document, { anchor: { path: ['body'], offset: 36 }, focus: { path: ['body'], offset: 36 } }, 1, facts));
  expect(plain(list.text)).toContain('tree, 3');
  expect(validate(list.document)).toEqual([]);
});

test('an entry stands behind the words, not behind the end of their paragraph', () => {
  const start = document([table([['tree']])]), after = done(start, markIndexEntry(start, { anchor: at(start, '|tree').anchor, focus: { ...at(start, 'tree|').focus, offset: 5 } })).document;
  expect([fields(after), validate(after)]).toEqual([[], []]);
  expect(shown(after)).toBe('[tree<fieldStart><fieldEnd>]\n');
});

test('citations and their table', () => {
  const start = document('See Roe v. Wade.\n\n'), marked = done(start, markCitation(start, at(start, '[Roe v. Wade]'), { long: 'Roe v. Wade, 410 U.S. 113' })).document;
  expect(fields(marked)).toEqual(['TA \\l "Roe v. Wade, 410 U.S. 113" \\s "Roe v. Wade" \\c 1']);
  expect(plain(done(marked, insertAuthorities(marked, { anchor: { path: ['body'], offset: 19 }, focus: { path: ['body'], offset: 19 } }, 1, facts)).text)).toContain('Cases\nRoe v. Wade, 410 U.S. 113\t3');
});

test('a list of figures', () => {
  const start = document('');
  expect(fields(done(start, insertFigures(start, at(start, '|'), 'My figure')).document)).toEqual(['TOC \\h \\z \\c "My figure"']);
});

test('the sum of the numbers above, or of those to the left', () => {
  const start = document([table([['1', '2'], ['4', ''], ['x', '']])]);
  const below = done(start, insertFormula(start, { anchor: { path: ['body', 0, 'rows', 1, 'cells', 1, 'content'], offset: 0 }, focus: { path: ['body', 0, 'rows', 1, 'cells', 1, 'content'], offset: 0 } }));
  expect(plain(below.text)).toBe('[1|2 / 4|2 / x|]\n');
  expect(plain(done(start, insertFormula(start, at(start, 'x|'), 'MAX(A1:B2)*2')).text)).toBe('[1|2 / 4| / x8|]\n');
});

test('a field to merge', () => {
  const start = document('Dear ,');
  expect(done(start, insertMergeField(start, at(start, 'Dear |,'), 'First name')).text).toBe('Dear <fieldStart>\u00abFirst name\u00bb<fieldEnd>,');
});

test('a cover page comes, is replaced and goes', () => {
  const start = document('text', { properties: { title: 'T', author: 'Bee' } }), first = done(start, setCoverPage(start, at(start, '|text'), coverPage(start))).document;
  expect(plainText(first.body, () => '')).toBe('T\nClick or tap here to enter text.\nBee\n\f\ntext');
  expect([hasCover(start), hasCover(first), validate(first), first.section.firstPageDiffers]).toEqual([false, true, [], true]);
  const second = done(first, setCoverPage(first, at(first, '|text'), [paragraph('Mine')])).document;
  expect(plainText(second.body, () => '')).toBe('Mine\n\f\ntext');
  const none = done(second, setCoverPage(second, at(second, '|text'), null)).document;
  expect([shown(none), none.section]).toEqual(['text', start.section]);

  // One that is around all there is leaves a paragraph.
  const all = { ...first, body: { blocks: first.body.blocks.slice(0, -1) } }, home = { anchor: { path: ['body'], offset: 0 }, focus: { path: ['body'], offset: 0 } };
  expect(done(all, setCoverPage(all, home, null)).document.body).toEqual({ blocks: [paragraph('')] });
});
