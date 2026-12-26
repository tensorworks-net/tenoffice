import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { select } from '../../core/text/edit/index.ts';
import { paragraph, richText } from '../../core/text/text.ts';
import type { SectionProps, WordDocument } from '../model.ts';
import { headerOf, insertSectionBreak, linkHeader, openHeader, removeHeader, removeSectionBreak, sectionsOf, setColumns, setOrientation, setSectionProps } from './sections.ts';
import { at, document, done, shown, table } from './testing.ts';
import { deleteSelection } from './text.ts';

const PAGE: SectionProps = { width: 600, height: 800, marginTop: 1, marginBottom: 2, marginLeft: 3, marginRight: 4, headerDistance: 5, footerDistance: 6 };
const withHeader: Partial<WordDocument> = { section: { ...PAGE, headers: { default: 'h' } }, headers: { h: richText('head') } };
const sections = (value: WordDocument) => sectionsOf(value).map(({ props: { start, headers, columns }, from, to }) => [from, to, start, headers?.default, columns?.count]);

test('a break in a paragraph: the second section is a new page with the headers of the first', () => {
  const start = document('abcd\nef', withHeader), after = done(start, insertSectionBreak(start, at(start, 'ab|cd')));
  expect(after.text).toBe('ab\ncd\nef');
  expect(sections(after.document)).toEqual([[0, 3, undefined, 'h', undefined], [3, 9, 'nextPage', undefined, undefined]]);
});

test('a break at the start of a paragraph makes no empty one', () => {
  const start = document('ab\ncd', withHeader);
  expect(done(start, insertSectionBreak(start, at(start, '|cd'), 'continuous')).text).toBe('ab\ncd');
  expect(done(start, insertSectionBreak(start, at(start, '|ab'))).text).toBe('\nab\ncd');
});

test('taking a break away: the text goes to the next section, the header stays', () => {
  const start = document('ab\ncd', withHeader), two = done(start, insertSectionBreak(start, at(start, '|cd'))).document;
  const wide = done(two, setSectionProps(two, at(two, '|cd'), { width: 900 })).document;
  const one = done(wide, removeSectionBreak(wide, at(wide, '|ab'))).document;
  expect([one.section.width, one.section.headers, sectionsOf(one).length]).toEqual([900, { default: 'h' }, 1]);
  const deleted = done(wide, deleteSelection(wide, at(wide, 'a[b\nc]d'))).document;
  expect([shown(deleted), deleted.section.headers, sectionsOf(deleted).length]).toEqual(['ad', { default: 'h' }, 1]);
});

test('the page on its side', () => {
  const start = document('a', { section: PAGE }), on = done(start, setOrientation(start, at(start, '|a'), true)).document;
  expect(on.section).toMatchObject({ width: 800, height: 600, landscape: true, marginTop: 3, marginRight: 1, marginBottom: 4, marginLeft: 2 });
  expect(done(on, setOrientation(on, at(on, '|a'), false)).document.section).toMatchObject({ width: 600, height: 800 });
});

test('margins that are set are for all pages, also where a file has others after the first', () => {
  const section: SectionProps = { ...PAGE, laterPages: { marginTop: 9, marginBottom: 9, marginLeft: 9, marginRight: 9, headerDistance: 9, footerDistance: 9 }, headerRoom: { least: 7, gap: 1 } };
  const start = document('a', { section }), change = (props: Partial<SectionProps>) => done(start, setSectionProps(start, at(start, '|a'), props)).document.section;
  expect(change({ marginLeft: 8 })).toEqual({ ...PAGE, marginLeft: 8 });
  expect(change({ rtl: true })).toEqual({ ...section, rtl: true });
});

test('columns for a part of the text give it a section', () => {
  const start = document('a\nb\nc', { section: PAGE }), after = done(start, setColumns(start, at(start, '[b]'), { count: 2, gap: 10 })).document;
  expect(sections(after).map(([from, to, start, , count]) => [from, to, start, count])).toEqual([[0, 2, undefined, undefined], [2, 4, 'continuous', 2], [4, 6, 'continuous', undefined]]);
  expect(sections(done(start, setColumns(start, at(start, '|b'), { count: 2, gap: 10 })).document)).toEqual([[0, 6, undefined, undefined, 2]]);
});

test('columns for a table alone give it a section too, which ends with the paragraph after it', () => {
  const start = document([paragraph('a'), table([['b']]), paragraph('c'), paragraph('d')], { section: PAGE }), after = done(start, setColumns(start, select(['body'], 2, 3), { count: 2, gap: 10 })).document;
  expect(sections(after).map(([from, to, start, , count]) => [from, to, start, count])).toEqual([[0, 2, undefined, undefined], [2, 5, 'continuous', 2], [5, 7, 'continuous', undefined]]);
});

test('a header is made when it is first opened, with what it takes to be seen', () => {
  const start = document('a\nb'), two = done(start, insertSectionBreak(start, at(start, '|b'))).document;
  const place = { section: 0, kind: 'headers', variant: 'first' } as const, { ops, selection } = openHeader(two, place), after = applyAll(two, ops);
  expect(sectionsOf(after)[0]!.props).toMatchObject({ firstPageDiffers: true, headers: { first: selection.focus.path[1] } });
  expect(after.headers[selection.focus.path[1]!]).toEqual({ blocks: [paragraph('', { style: 'Header' })] });
  expect(openHeader(after, place)).toEqual({ ops: [], selection });
  expect(applyAll(two, openHeader(two, { ...place, variant: 'even' }).ops).settings.evenAndOddHeaders).toBe(true);
});

test('a header of its own, the same as before, and none', () => {
  const start = document('a\nb', withHeader), two = done(start, insertSectionBreak(start, at(start, '|b'))).document, place = { section: 1, kind: 'headers', variant: 'default' } as const, here = at(two, '|b');
  expect(headerOf(two, place)).toEqual({ id: 'h', linked: true });
  const own = applyAll(two, linkHeader(two, here, place, false).ops), { id, linked } = headerOf(own, place)!;
  expect([linked, id === 'h', shown(own.headers[id]!)]).toEqual([false, false, 'head']);
  expect(headerOf(applyAll(own, linkHeader(own, here, place, true).ops), place)).toEqual({ id: 'h', linked: true });
  const none = applyAll(two, removeHeader(two, here, place).ops);
  expect(shown(none.headers[headerOf(none, place)!.id]!)).toBe('');
  expect(headerOf(applyAll(start, removeHeader(start, here, { ...place, section: 0 }).ops), { ...place, section: 0 })).toBeUndefined();
});
