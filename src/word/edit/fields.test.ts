import { expect, test } from 'vitest';
import { embedded, paragraph, run, type Embed, type Paragraph } from '../../core/text/text.ts';
import type { Pagination } from '../fields/index.ts';
import { validate } from './check.ts';
import { fieldAt, insertCaption, insertContents, insertField, insertPageNumber, insertReferenceTo, lockFields, refreshFields, unlinkFields } from './fields.ts';
import { at, document, done, shown } from './testing.ts';

const plain = (text: string): string => text.replace(/<[^>]*>/g, '');
const paginate = (): Pagination => ({ pages: 9, pageOf: () => ({ number: 3, text: '3', section: 1, sectionPages: 9 }) as never });

test('a field says at once what can be known', () => {
  const start = document('ab', { properties: { title: 'T' } });
  const after = done(start, insertField(start, at(start, 'a|b'), 'TITLE'));
  expect(after.text).toBe('a<fieldStart>T<fieldEnd>b');
  expect(after.selection.focus.offset).toBe(4);
  expect(done(start, insertField(start, at(start, '[ab]'), 'PAGE', { result: '1' })).text).toBe('<fieldStart>1<fieldEnd>');
});

test('a field looks like the text it is in', () => {
  const start = document([paragraph([run('ab', { bold: true, size: 20 })])]);
  expect((done(start, insertField(start, at(start, 'a|b'), 'AUTHOR', { result: 'x' })).document.body.blocks[0] as Paragraph).content.every(({ props }) => props.bold && props.size === 20)).toBe(true);
});

test('page 1 of 1', () => {
  const start = document('');
  expect(done(start, insertPageNumber(start, { anchor: { path: ['body'], offset: 0 }, focus: { path: ['body'], offset: 0 } }, 'Page # of ##')).text).toBe('Page <fieldStart>1<fieldEnd> of <fieldStart>1<fieldEnd>');
});

test('captions count', () => {
  const start = document('a\nb'), one = done(start, insertCaption(start, at(start, '|b'), 'Figure', ': Second')).document;
  expect(plain(shown(one))).toBe('a\nb\nFigure 1: Second');
  const two = done(one, insertCaption(one, at(one, '|a'), 'Figure'));
  expect(plain(two.text)).toBe('a\nFigure 1\nb\nFigure 2: Second');
  expect(plain(shown(two.document)).split('\n')[1]).toBe('Figure 1');
  expect((two.document.body.blocks[1] as Paragraph).props).toEqual({ style: 'Caption' });
});

test('a reference gives what it refers to a bookmark, once', () => {
  const start = document([paragraph('Title', { style: 'Heading1' }), paragraph('see ')]);
  const one = done(start, insertReferenceTo(start, at(start, 'see |'), at(start, 'Ti|tle')));
  expect(one.text).toBe('<bookmarkStart>Title<bookmarkEnd>\nsee <fieldStart>Title<fieldEnd>');
  const two = done(one.document, insertReferenceTo(one.document, one.selection, at(one.document, 'Ti|tle')));
  expect(two.text.match(/bookmarkStart/g)).toHaveLength(1);
});

test('a table of contents', () => {
  const start = document([paragraph('One', { style: 'Heading1' }), paragraph('x'), paragraph('Two', { style: 'Heading2' })]);
  const after = done(start, insertContents(start, at(start, '|One'), { facts: { paginate } }));
  expect(plain(after.text).split('\n').filter(Boolean)).toEqual(['Contents', 'One\t3', 'Two\t3', 'One', 'x', 'Two']);
  expect(after.document.body.blocks.map((block) => (block as Paragraph).props?.style)).toEqual([undefined, 'TOCHeading', 'TOC1', 'TOC2', undefined, undefined, 'Heading1', undefined, 'Heading2']);
});

test('up to date, locked, and turned into text', () => {
  const start = document([paragraph([run('a'), embedded({ type: 'fieldStart', instruction: 'TITLE' } as never), run('old'), embedded({ type: 'fieldEnd' }), run('b')])], { properties: { title: 'new' } });
  expect(done(start, refreshFields(start, at(start, 'o|ld'))).text).toBe('a<fieldStart>new<fieldEnd>b');
  expect(refreshFields(start, at(start, '|a')).ops).toEqual([]);
  expect(done(start, refreshFields(start, at(start, '|a'), {}, 'document')).text).toBe('a<fieldStart>new<fieldEnd>b');
  const locked = done(start, lockFields(start, at(start, 'o|ld'), true)).document;
  expect(refreshFields(locked, at(locked, 'o|ld')).ops).toEqual([]);
  expect(fieldAt(start, at(start, 'o|ld'))).toMatchObject({ path: ['body', 1], from: 2, to: 5 });
  expect(done(start, unlinkFields(start, at(start, 'o|ld'))).text).toBe('aoldb');
});

test('a bookmark that begins in the code of a field goes with it', () => {
  const code = { blocks: [paragraph([run('PAGE '), embedded({ type: 'bookmarkStart', id: '1', name: 'x' } as Embed)])] };
  const start = document([paragraph([embedded({ type: 'fieldStart', instruction: 'PAGE', code } as Embed), run('1'), embedded({ type: 'fieldEnd' }), embedded({ type: 'bookmarkEnd', id: '1' } as Embed), run('a')])]);
  expect(validate(start)).toEqual([]);
  const after = done(start, unlinkFields(start, at(start, '|1'), 'document'));
  expect([after.text, validate(after.document)]).toEqual(['1a', []]);
});
