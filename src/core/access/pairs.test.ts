import { expect, test } from 'vitest';
import { pairs } from './pairs.ts';
import type { AccessNode } from './tree.ts';

const says = (...all: readonly string[]): AccessNode[] => all.map((text) => ({ role: text.startsWith('#') ? 'heading' : 'paragraph', children: [{ role: 'text', text }] }));
const rows = (...all: readonly number[]): AccessNode[] => all.map((row) => ({ role: 'row', row }));

test('a paragraph that is new in the middle is new, and the others stay what they were', () => {
  expect(pairs(says('a', 'b', 'c'), says('a', 'new', 'b', 'c'))).toEqual([0, undefined, 1, 2]);
});
test('one that has been edited is the same one', () => {
  expect(pairs(says('a', 'b', 'c'), says('a', 'B', 'c'))).toEqual([0, 1, 2]);
});
test('one that is gone takes no other with it', () => {
  expect(pairs(says('a', 'b', 'c'), says('a', 'c'))).toEqual([0, 2]);
});
test('a paragraph that has become a heading is another thing', () => {
  expect(pairs(says('a'), says('#a'))).toEqual([undefined]);
});
test('rows are known by their numbers when a sheet is scrolled', () => {
  expect(pairs(rows(1, 2, 3), rows(2, 3, 4))).toEqual([1, 2, undefined]);
});
test('of empty paragraphs the one that has moved is another', () => {
  const empty = (y: number): AccessNode => ({ role: 'paragraph', box: { x: 0, y, width: 1, height: 1 } });
  expect(pairs([empty(0), empty(1)], [empty(0), empty(1), empty(2)])).toEqual([0, 1, undefined]);
});
