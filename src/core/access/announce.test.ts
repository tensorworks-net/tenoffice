import { expect, test } from 'vitest';
import { announceThing, contextChange } from './announce.ts';
import { trailTo, type AccessNode, type Trail } from './tree.ts';

const text = (said: string): AccessNode => ({ role: 'text', text: said, start: 0 });
const paragraph = (start: number, said: string, more: Partial<AccessNode> = {}): AccessNode => ({ role: 'paragraph', start, children: [text(said)], ...more });
const cell = (row: number, column: number, said: string): AccessNode => ({ role: 'cell', row, column, path: ['rows', row, 'cells', column, 'content'], children: [paragraph(0, said)] });
const page: AccessNode = { role: 'page', children: [{ role: 'group', path: ['body'], children: [
  paragraph(0, 'One'), { ...paragraph(4, 'Two'), role: 'heading', level: 2 },
  { role: 'table', start: 8, rows: 2, columns: 2, children: [{ role: 'row', row: 0, children: [cell(0, 0, 'a'), cell(0, 1, 'b')] }, { role: 'row', row: 1, children: [cell(1, 0, 'c'), cell(1, 1, 'd')] }] },
  { role: 'list', level: 1, children: [{ role: 'item', children: [paragraph(9, 'x')] }, { role: 'item', children: [paragraph(11, 'y')] }] },
] }] };
const at = (offset: number, ...path: (string | number)[]): Trail => trailTo(page, { path: ['body', ...path], offset })!;

test('into a heading and out of it', () => {
  expect(contextChange(at(1), at(5))).toBe('heading level 2');
  expect(contextChange(at(5), at(1))).toBe('');
  expect(contextChange(at(5), at(6))).toBe('');
});

test('into a table, from cell to cell, and out of it', () => {
  const first = at(0, 8, 'rows', 0, 'cells', 0, 'content'), next = at(0, 8, 'rows', 0, 'cells', 1, 'content');
  expect(contextChange(at(5), first)).toBe('table with 2 rows and 2 columns, row 1 column 1');
  expect(contextChange(first, next)).toBe('row 1 column 2');
  expect(contextChange(next, at(1))).toBe('out of table');
});

test('lists say how many items they have, and each which it is', () => {
  expect(contextChange(at(1), at(9))).toBe('list with 2 items, 1 of 2');
  expect(contextChange(at(9), at(11))).toBe('2 of 2');
  expect(contextChange(at(11), at(0))).toBe('out of list');
});

test('a thing that is selected says what it is, what is in it and how large', () => {
  expect(announceThing({ role: 'picture', name: 'A cat', box: { x: 0, y: 0, width: 30.4, height: 20 } })).toBe('A cat, selected, 30 by 20 points');
  expect(announceThing({ role: 'group', children: [paragraph(0, 'Hello')] })).toBe('Hello, selected');
});
