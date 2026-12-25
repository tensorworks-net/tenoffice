import { expect, test } from 'vitest';
import { withLists, type ListPlace } from './lists.ts';
import type { AccessNode } from './tree.ts';

const item = (name: string, level?: number, more: Partial<ListPlace> = {}) =>
  ({ node: { role: 'paragraph', name } as const, ...(level !== undefined && { place: { list: '1', level, ...more } }) });
const shown = (nodes: readonly AccessNode[]): string => nodes.map(({ role, name, children = [], ordered }) =>
  (role === 'paragraph' ? name : `${role === 'list' ? (ordered ? 'ol' : 'ul') : ''}(${shown(children)})`)).join(' ');

test('paragraphs of a list become items, and those below them lists in these', () => {
  expect(shown(withLists([item('before'), item('a', 0), item('b', 1), item('c', 1), item('d', 0), item('after')]))).toBe('before ul((a ul((b) (c))) (d)) after');
});
test('two lists after each other stay two', () => {
  expect(shown(withLists([item('a', 0), item('b', 0, { list: '2', ordered: true })]))).toBe('ul((a)) ol((b))');
});
test('what begins on a deeper level, or skips one, makes no item without anything in it', () => {
  expect(shown(withLists([item('a', 2), item('b', 2)]))).toBe('ul((a) (b))');
  expect(shown(withLists([item('a', 0), item('b', 2)]))).toBe('ul((a ul((b))))');
  expect(shown(withLists([item('a', 1), item('b', 0)]))).toBe('ul((ul((a))) (b))');
});
