import { expect, test } from 'vitest';
import { select } from '../../core/text/edit/index.ts';
import { paragraph, type Block } from '../../core/text/text.ts';
import { chapterAt, moveChapter, moveParagraphs, outlineOf, shiftHeadings } from './outline.ts';
import { at, caretIn, document, done, table } from './testing.ts';

const heading = (text: string, level: number) => paragraph(text, { style: `Heading${level}` });
const book = () => document([paragraph('Preface'), heading('One', 1), paragraph('text'), heading('Sub', 2), paragraph('more'), table([['cell']]), heading('Two', 1), paragraph('last')]);

test('the outline says how far each chapter goes', () => {
  expect(outlineOf(book()).map(({ level, text, from, to }) => [level, text, from, to])).toEqual([[1, 'One', 8, 27], [2, 'Sub', 17, 27], [1, 'Two', 27, 36]]);
});

test('an outline level counts without a heading style, an empty heading does not', () => {
  expect(outlineOf(document([paragraph('a', { outlineLevel: 2 }), heading('', 1), paragraph('b')])).map(({ level, text }) => [level, text])).toEqual([[3, 'a']]);
});

test('a chapter moves with all that is in it, and the caret goes along', () => {
  const book_ = book(), [one, , two] = outlineOf(book_);
  const moved = done(book_, moveChapter(book_, at(book_, 'ce|ll'), one!, undefined));
  expect(moved.text).toBe('Preface\nTwo\nlast\nOne\ntext\nSub\nmore\n[cell]\n');
  expect(caretIn(moved.document, moved.selection)).toBe('ce|ll');
  expect(done(book_, moveChapter(book_, at(book_, 'la|st'), two!, one)).text).toBe('Preface\nTwo\nlast\nOne\ntext\nSub\nmore\n[cell]\n');
});

test('a chapter is not put into itself', () => {
  const book_ = book(), [one, sub] = outlineOf(book_);
  expect(moveChapter(book_, at(book_, 'O|ne'), one!, sub).ops).toEqual([]);
});

test('a bookmark that begins in a chapter and ends after it stays', () => {
  const book_ = document([heading('One', 1), paragraph([{ embed: { type: 'bookmarkStart', id: 'b', name: 'b' }, props: {} }, { text: 'a', props: {} }] as never), heading('Two', 1), paragraph([{ text: 'b', props: {} }, { embed: { type: 'bookmarkEnd', id: 'b' }, props: {} }] as never)]);
  const [one] = outlineOf(book_);
  expect(done(book_, moveChapter(book_, at(book_, 'O|ne'), one!, undefined)).text).toBe('<bookmarkStart>Two\nb<bookmarkEnd>\nOne\na');
});

test('headings go a level down, with those under them or alone', () => {
  const book_ = book(), levels = (within: boolean) => outlineOf(done(book_, shiftHeadings(book_, at(book_, 'te|xt'), 1, within)).document).map(({ level }) => level);
  expect(levels(false)).toEqual([2, 2, 1]);
  expect(levels(true)).toEqual([2, 3, 1]);
  expect(chapterAt(book_, at(book_, 'ce|ll'))?.text).toBe('Sub');
});

test('paragraphs change places with the one before or after them, rows with rows', () => {
  const text = document('one\ntwo\nthree'), down = done(text, moveParagraphs(text, at(text, 'o[ne', 't]wo'), 1));
  expect(down.text).toBe('three\none\ntwo');
  expect(done(text, moveParagraphs(text, at(text, 't|wo'), -1)).text).toBe('two\none\nthree');
  expect(moveParagraphs(text, at(text, 'o|ne'), -1).ops).toEqual([]);
  // The end of a control stays where its start is, and what comes after it is one place nearer.
  const marker = (type: string): Block => ({ type, block: true, id: '1' } as unknown as Block), held = document([marker('controlStart'), paragraph('in'), marker('controlEnd'), paragraph('after')]);
  const moved = done(held, moveParagraphs(held, select(['body'], 1, 6), -1));
  expect([moved.text, moved.selection.focus.offset]).toEqual(['in\nafter\n<controlStart>\n\n<controlEnd>', 4]);
  // Text that has lost its mark to others does not run into what comes after that end.
  const torn = document([{ ...paragraph('out'), open: true }, marker('controlStart'), paragraph('in'), marker('controlEnd'), paragraph('after')]);
  expect(done(torn, moveParagraphs(torn, select(['body'], 0, 5), 1)).text).toBe('<controlStart>\n\n<controlEnd>\nout\nin\nafter');
  const cells = document([table([['a'], ['b'], ['c']])]);
  expect(done(cells, moveParagraphs(cells, at(cells, 'a|'), 1)).text).toBe('[b / a / c]\n');
});
