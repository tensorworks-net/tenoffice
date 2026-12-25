import { expect, test } from 'vitest';
import { positionOf, textIn, trailTo, type AccessNode } from './tree.ts';

const text = (said: string, start = 0): AccessNode => ({ role: 'text', text: said, start });
const page: AccessNode = {
  role: 'page', children: [
    { role: 'group', path: ['body'], children: [
      { role: 'heading', level: 1, start: 0, children: [text('Title')] },
      { role: 'paragraph', start: 6, children: [text('See '), { role: 'link', url: 'https://example.com', children: [text('this', 4)] }, { role: 'picture', name: 'Logo', start: 8, path: ['drawing'] }] },
      { role: 'table', start: 16, children: [{ role: 'row', row: 0, children: [
        { role: 'cell', row: 0, column: 0, path: ['rows', 0, 'cells', 0, 'content'], children: [{ role: 'paragraph', start: 0, children: [text('a')] }] },
        { role: 'cell', row: 0, column: 1, path: ['rows', 0, 'cells', 1, 'content'], children: [{ role: 'paragraph', start: 0, children: [text('b')] }, { role: 'paragraph', start: 2, children: [] }] },
      ] }] },
      { role: 'paragraph', start: 17, children: [text('After')] },
    ] },
  ],
};
const roles = (position: Parameters<typeof trailTo>[1]) => trailTo(page, position)?.map(({ role }) => role).join(' ');

test('the way to a position goes to the innermost node there', () => {
  expect(roles({ path: ['body'], offset: 2 })).toBe('page group heading text');
  expect(roles({ path: ['body'], offset: 11 })).toBe('page group paragraph link text');
  expect(roles({ path: ['body', 16, 'rows', 0, 'cells', 1, 'content'], offset: 2 })).toBe('page group table row cell paragraph');
  expect(roles({ path: ['body'], offset: 18 })).toBe('page group paragraph text');
});

test('and to a thing by its path', () => {
  expect(roles({ path: ['body', 14, 'drawing'] })).toBe('page group paragraph picture');
});

test('a way says where in the document it leads', () => {
  for (const position of [{ path: ['body'], offset: 10 }, { path: ['body', 16, 'rows', 0, 'cells', 1, 'content'], offset: 2 }, { path: ['body', 14, 'drawing'] }]) {
    expect(positionOf(trailTo(page, position)!)).toEqual(position);
  }
});

test('all that is said, a line for each paragraph', () => {
  expect(textIn(page)).toBe('Title\nSee thisLogo\na\nb\n\nAfter');
});

test('a list that begins later does not hold what comes before it', () => {
  const root: AccessNode = { role: 'page', path: ['body'], children: [{ role: 'paragraph', start: 0, children: [] }, { role: 'list', children: [{ role: 'item', children: [{ role: 'paragraph', start: 4 }] }] }] };
  expect(trailTo(root, { path: ['body'], offset: 2 })!.map(({ role }) => role)).toEqual(['page', 'paragraph']);
  expect(trailTo(root, { path: ['body'], offset: 5 })!.map(({ role }) => role)).toEqual(['page', 'list', 'item', 'paragraph']);
});
