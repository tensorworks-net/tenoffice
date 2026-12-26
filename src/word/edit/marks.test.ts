import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { embedded, paragraph, run, type Paragraph } from '../../core/text/text.ts';
import { addBookmark, bookmarksIn, goToBookmark, linkAt, removeBookmark, setLink } from './marks.ts';
import { at, document, done, shown, table } from './testing.ts';

const url = 'https://example.org/', block = (value: ReturnType<typeof document>) => value.body.blocks[0] as Paragraph;

test('the selection becomes a link, a caret writes one', () => {
  const start = document('see this'), after = done(start, setLink(start, at(start, 'see [this]'), { url })).document;
  expect(block(after)).toEqual(paragraph([run('see '), run('this', { link: { url }, style: 'Hyperlink' })]));
  expect(after.styles['Hyperlink']).toBeDefined();
  expect(done(start, setLink(start, at(start, 'see |this'), { url }, 'here')).text).toBe('see herethis');
});

test('a caret in a link changes all of it, or takes it away', () => {
  const start = document([paragraph([run('a '), run('li', { link: { url }, style: 'Hyperlink', bold: true }), run('nk', { link: { url }, style: 'Hyperlink' }), run(' b')])]);
  expect(linkAt(start, at(start, 'l|ink'))).toEqual({ path: ['body'], from: 2, to: 6, link: { url } });
  expect(linkAt(start, at(start, 'a| '))).toBeUndefined();
  const other = { anchor: 'x' };
  expect(block(done(start, setLink(start, at(start, 'l|ink'), other)).document).content.map(({ props }) => props.link)).toEqual([undefined, other, other, undefined]);
  expect(block(done(start, setLink(start, at(start, 'l|ink'), null)).document)).toEqual(paragraph([run('a '), run('li', { bold: true }), run('nk b')]));
});

test('links that are fields', () => {
  const start = document([paragraph([run('a'), embedded({ type: 'fieldStart', instruction: 'HYPERLINK "http://x"' } as never), run('link', { style: 'Hyperlink' }), embedded({ type: 'fieldEnd' })])]);
  expect(linkAt(start, at(start, 'li|nk'))).toMatchObject({ link: { url: 'http://x' }, from: 2, to: 6 });
  const changed = done(start, setLink(start, at(start, 'li|nk'), { url, tooltip: 'say "hi"' })).document;
  expect(linkAt(changed, at(changed, 'li|nk'))!.link).toEqual({ url, tooltip: 'say "hi"' });
  const none = done(start, setLink(start, at(start, 'li|nk'), null));
  expect([block(none.document), none.selection.focus.offset]).toEqual([paragraph('alink'), 3]);
});

test('bookmarks: made, found, moved, removed', () => {
  const start = document('one two'), one = done(start, addBookmark(start, at(start, '[one] two'), 'here')).document;
  expect(shown(one)).toBe('<bookmarkStart>one<bookmarkEnd> two');
  expect(goToBookmark(one, 'HERE')).toEqual({ anchor: { path: ['body'], offset: 1 }, focus: { path: ['body'], offset: 4 } });
  const moved = done(one, addBookmark(one, at(one, '[two]'), 'here')).document;
  expect(shown(moved)).toBe('one <bookmarkStart>two<bookmarkEnd>');
  expect(shown(applyAll(moved, removeBookmark(moved, at(start, '|one'), 'here').ops))).toBe('one two');
  expect(() => addBookmark(start, at(start, '[one]'), '1 x')).toThrow(RangeError);
});

test('markers around a table stand in the text before and after it, those around cells in the cells', () => {
  const start = document([paragraph('a'), table([['b', 'c']]), paragraph('d')]);
  expect(done(start, addBookmark(start, at(start, '[a', 'd]'), 'x')).text).toBe('<bookmarkStart>a\n[b|c]\nd<bookmarkEnd>');
  const cells = done(start, addBookmark(start, at(start, '[b', 'c]'), 'x')).document;
  expect(shown(cells)).toBe('a\n[<bookmarkStart>b|c<bookmarkEnd>]\nd');
  expect(bookmarksIn(cells).map(({ name }) => name)).toEqual(['x']);
  expect(shown(applyAll(cells, removeBookmark(cells, at(start, '|a'), 'x').ops))).toBe('a\n[b|c]\nd');
});
