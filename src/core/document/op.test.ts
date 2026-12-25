import { expect, test } from 'vitest';
import { embedded, paragraph, plainText, richText, run, type RichText } from '../text/text.ts';
import { apply, applyAll, get, mapPath, mapPosition, type Op } from './op.ts';

const cell = (text: string) => ({ content: richText(text) });
const document = {
  title: 'x',
  slides: [{ name: 'a' }, { name: 'b' }],
  body: richText([paragraph('ab'), { type: 'table', block: true, rows: [{ cells: [cell('one'), cell('two')] }] } as never, paragraph([run('c'), embedded({ type: 'image' })])]),
};
const CELL = ['body', 3, 'rows', 0, 'cells', 1, 'content'];

test('paths go through properties, lists and the objects in text', () => {
  expect(get(document, ['slides', 1, 'name'])).toBe('b');
  expect(plainText(get(document, CELL) as RichText)).toBe('two');
  expect(get(document, ['nothing', 'here'])).toBeUndefined();
});

test('properties, lists and text change; the rest stays the same object', () => {
  const after = applyAll(document, [
    { path: ['title'], set: undefined },
    { path: ['slides'], at: 1, remove: 0, insert: [{ name: 'new' }] },
    { path: ['slides', 2, 'name'], set: 'B' },
    { path: CELL, delta: [{ retain: 3 }, { insert: '!' }] },
  ]);
  expect('title' in after).toBe(false);
  expect(after.slides).toEqual([{ name: 'a' }, { name: 'new' }, { name: 'B' }]);
  expect(after.slides[0]).toBe(document.slides[0]);
  expect(plainText(get(after, CELL) as RichText)).toBe('two!');
  expect(after.body.blocks[0]).toBe(document.body.blocks[0]);
  expect(plainText(get(document, CELL) as RichText)).toBe('two');
});

test('a place that is not there is an error', () => {
  for (const op of [
    { path: ['none', 'x'], set: 1 },
    { path: ['slides', 5, 'name'], set: 1 },
    { path: ['slides'], at: 1, remove: 2, insert: [] },
    { path: ['title'], delta: [] },
    { path: ['title'], edit: 1 },
  ] as Op[]) expect(() => apply(document, op)).toThrow();
});

test('paths move with what they point at', () => {
  const insert: Op = { path: ['slides'], at: 0, remove: 0, insert: [{}] };
  expect(mapPath(['slides', 1, 'name'], insert)).toEqual(['slides', 2, 'name']);
  expect(mapPath(['title'], insert)).toEqual(['title']);
  expect(mapPath(['slides', 1, 'name'], { path: ['slides'], at: 1, remove: 1, insert: [] })).toBeUndefined();
  expect(mapPath(CELL, { path: ['body'], delta: [{ insert: 'xx' }] })).toEqual(CELL.with(1, 5));
  expect(mapPath(CELL, { path: ['body'], delta: [{ retain: 2 }, { delete: 2 }] })).toBeUndefined();
});

test('positions move with their text', () => {
  const at = { path: CELL, offset: 2 };
  expect(mapPosition(at, { path: CELL, delta: [{ insert: 'xx' }] })).toEqual({ path: CELL, offset: 4 });
  expect(mapPosition(at, { path: ['body'], delta: [{ insert: 'x' }] })).toEqual({ path: CELL.with(1, 4), offset: 2 });
  expect(mapPosition(at, { path: ['title'], set: 'y' })).toBe(at);
});
