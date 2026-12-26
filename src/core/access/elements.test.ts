import { expect, test } from 'vitest';
import { elementFor, linesIn, referring } from './elements.ts';
import type { AccessLook, AccessNode } from './tree.ts';
import { ENGLISH } from './words.ts';

const element = (node: AccessNode, inGrid = false) => elementFor(node, { words: ENGLISH, prefix: 'p-', inGrid });
const look: AccessLook = { family: 'Test', size: 10 };
const text = (said: string, x: number, y: number, width: number, more: Partial<AccessNode> = {}): AccessNode => ({ role: 'text', text: said, box: { x, y, width, height: 12 }, look, ...more });

test('headings are those of HTML as far as it has them', () => {
  expect(element({ role: 'heading', level: 2 })).toMatchObject({ tag: 'h2', attributes: {} });
  expect(element({ role: 'heading', level: 8 })).toMatchObject({ tag: 'div', attributes: { role: 'heading', 'aria-level': '8' } });
});

test('cells count from one, and those of a grid are ones to move between', () => {
  const cell: AccessNode = { role: 'cell', row: 1, column: 2, columns: 2, rows: 1 };
  expect(element(cell).attributes).toEqual({ role: 'cell', 'aria-colindex': '3', 'aria-colspan': '2' });
  expect(element({ ...cell, selected: true }, true).attributes).toMatchObject({ role: 'gridcell', 'aria-selected': 'true' });
});

test('a link leads only to where a link may', () => {
  expect(element({ role: 'link', url: 'https://example.com' }).attributes).toMatchObject({ href: 'https://example.com' });
  expect(element({ role: 'link', url: 'javascript:alert(1)' }).attributes).not.toHaveProperty('href');
});

test('what refers to another does so by the ids of this layer', () => {
  const ids = new Set(['comment-1', 'note-1']);
  expect(referring({ role: 'marked', refers: 'comment-1' }, 'p-', ids)).toEqual({ 'aria-details': 'p-comment-1' });
  expect(referring({ role: 'noteLink', refers: 'note-1' }, 'p-', ids)).toEqual({ 'aria-details': 'p-note-1', href: '#p-note-1', role: 'doc-noteref' });
  expect(referring({ role: 'noteLink', refers: 'note-2' }, 'p-', ids)).toEqual({ role: 'link' }); // on the next page
  expect(element({ role: 'comment', id: 'comment-1' }).attributes['id']).toBe('p-comment-1');
});

test('fields of a form say their state, also that they are not ticked', () => {
  expect(element({ role: 'checkbox', name: 'Yes', checked: false }).attributes).toMatchObject({ role: 'checkbox', 'aria-checked': 'false', 'aria-label': 'Yes' });
  expect(element({ role: 'field', name: 'Name', locked: true, required: true }).attributes).toMatchObject({ role: 'textbox', 'aria-readonly': 'true', 'aria-required': 'true' });
});

test('superscript is an element of its own', () => {
  expect([element({ role: 'text', text: '2', look: { ...look, raised: 1 } }).tag, element({ role: 'text', text: '2', look: { ...look, raised: -1 } }).tag]).toEqual(['sup', 'sub']);
});

test('pieces of a line have the room between them before them, and a line that is simply full ends after the last', () => {
  const one = text('one ', 10, 0, 20), tab: AccessNode = { role: 'text', text: '\t', box: { x: 30, y: 0, width: 20, height: 12 } }, two = text('two', 50, 0, 15), three = text('three', 0, 14, 25);
  const places = linesIn([one, tab, two, three], 100);
  expect([one, tab, two, three].map((node) => places.get(node))).toEqual([
    { before: 10, height: 14 }, { before: 0, height: 14 }, { before: 20, height: 14, ends: true }, { before: 0, height: 12 },
  ]);
});

test('what stands in a link or a comment is in the lines of the paragraph', () => {
  const one = text('one ', 0, 0, 20), two = text('two', 20, 0, 15);
  expect(linesIn([one, { role: 'link', children: [two] }], 100).get(two)).toEqual({ before: 0, height: 12 });
});

test('in a paragraph from right to left the room is at the right', () => {
  const one = text('\u05d0', 60, 0, 30), two = text('\u05d1', 40, 0, 15);
  const places = linesIn([one, two], 100, true);
  expect([places.get(one), places.get(two)]).toEqual([{ before: 10, rtl: true, height: 12 }, { before: 5, rtl: true, height: 12 }]);
});

test('where some of a line runs the other way the room is before what comes first on the page', () => {
  const one = text('\u05d0', 30, 0, 20, { rtl: true }), two = text('\u05d1', 10, 0, 20, { rtl: true }), places = linesIn([one, two], 100);
  expect([places.get(one)!.before, places.get(two)!.before]).toEqual([0, 10]);
});

test('letters are lowered to their baseline where the browser would put them elsewhere', () => {
  const style = (baseline: number, onPixels: boolean): string => elementFor(text('x', 0, 0, 5, { baseline }), { words: ENGLISH, prefix: '', place: { before: 0, height: 13 }, measure: () => ({ ascent: 8, descent: 2, width: 5, onPixels }) }).style;
  expect(style(9, true)).not.toContain('top:');
  expect(style(10.5, true)).toContain('position:relative;top:1.5px');
  expect(style(10.5, false)).toContain('position:relative;top:1px');
});

test('letters of a narrower font are put further apart, as wide as those on the page', () => {
  const style = (width: number): string => elementFor(text('four', 0, 0, 20, { baseline: 9 }), { words: ENGLISH, prefix: '', place: { before: 0, height: 12 }, measure: () => ({ ascent: 8, descent: 2, width }) }).style;
  expect(style(16)).toContain('letter-spacing:1px');
  expect(style(19.8)).not.toContain('letter-spacing');
});
