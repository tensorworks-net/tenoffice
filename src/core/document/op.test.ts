import { expect, test } from 'vitest';
import { embedAt, embedded, paragraph, plainText, richText, run, textLength, type RichText } from '../text/text.ts';
import { apply, applyAll, get, inLetters, mapPath, mapPosition, type Op } from './op.ts';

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

test('something may have the name of what every object has', () => {
  expect(get({ styles: {} }, ['styles', 'constructor'])).toBeUndefined();
  const named = apply({ styles: {} }, { path: ['styles', 'constructor'], set: { bold: true } });
  expect(get(named, ['styles', 'constructor', 'bold'])).toBe(true);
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

test('changing very many items of a list copies it once, and leaves the old one as it was', () => {
  const list = Array.from({ length: 50_000 }, (_, i) => ({ i })), before = { list };
  const start = process.cpuUsage();
  const after = applyAll(before, list.map((_, i): Op => ({ path: ['list', i, 'i'], set: i + 1 })));
  expect(process.cpuUsage(start).user / 1000).toBeLessThan(1000); // about 20 ms; a copy for each is several seconds
  expect([before.list[7], after.list[7], after.list.length]).toEqual([{ i: 7 }, { i: 8 }, 50_000]);
  const inserted = applyAll(before, [
    { path: ['list', 0, 'i'], set: 'x' }, { path: ['list'], at: 0, remove: 1, insert: [{ i: 'y' }] }, { path: ['list', 1, 'i'], set: 'z' },
  ]);
  expect([before.list.slice(0, 2), inserted.list.slice(0, 2)]).toEqual([[{ i: 0 }, { i: 1 }], [{ i: 'y' }, { i: 'z' }]]);
  expect(() => applyAll(before, [{ path: ['list', 0, 'i'], set: 1 }, { path: ['list', 50_000, 'i'], set: 1 }])).toThrow();
});

test('nothing put into a list that is not there makes none', () => {
  const document = { list: [1] };
  for (const path of [['list'], ['none']]) expect(applyAll(document, [{ path, at: 0, remove: 0, insert: [] }])).toBe(document);
  expect(() => applyAll(document, [{ path: ['list', 0], at: 0, remove: 0, insert: [] }])).toThrow(TypeError);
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

test('a list is put in another order, with the same objects in it', () => {
  const [a, b] = document.slides;
  const c = { name: 'c' }, d = { name: 'd' };
  const list = { slides: [a, b, c, d] };
  const moved = (move: number, count: number, to: number) => apply(list, { path: ['slides'], move, count, to }).slides;
  expect(moved(0, 1, 3)).toEqual([b, c, d, a]);
  expect(moved(2, 2, 0)).toEqual([c, d, a, b]);
  expect(moved(0, 2, 1)).toEqual([c, a, b, d]);
  expect(moved(2, 2, 0)[0]).toBe(c);
  expect(moved(1, 2, 1)).toBe(list.slides);
  for (const [move, count, to] of [[4, 1, 0], [0, 1, 4], [-1, 1, 0], [0, 1, -1], [3, 2, 0]] as const) expect(() => moved(move, count, to)).toThrow(RangeError);
});

test('after a move every path leads to the same thing as before', () => {
  const list = { slides: ['a', 'b', 'c', 'd', 'e'].map((name) => ({ name })) };
  for (let move = 0; move < 5; move++) {
    for (let count = 0; move + count <= 5; count++) {
      for (let to = 0; to + count <= 5; to++) {
        const op: Op = { path: ['slides'], move, count, to };
        const after = apply(list, op);
        for (const [i, slide] of list.slides.entries()) expect(get(after, mapPath(['slides', i], op)!), JSON.stringify({ ...op, i })).toBe(slide);
      }
    }
  }
  const op: Op = { path: ['slides'], move: 0, count: 1, to: 2 };
  expect(mapPath(['slides', 0, 'name'], op)).toEqual(['slides', 2, 'name']);
  expect(mapPath(['slides'], op)).toEqual(['slides']);
  expect(mapPosition({ path: ['slides', 1, 'text'], offset: 3 }, op)).toEqual({ path: ['slides', 0, 'text'], offset: 3 });
});

test('positions move with their text', () => {
  const at = { path: CELL, offset: 2 };
  expect(mapPosition(at, { path: CELL, delta: [{ insert: 'xx' }] })).toEqual({ path: CELL, offset: 4 });
  expect(mapPosition(at, { path: ['body'], delta: [{ insert: 'x' }] })).toEqual({ path: CELL.with(1, 4), offset: 2 });
  expect(mapPosition(at, { path: ['title'], set: 'y' })).toBe(at);
});

test('a stretch of a text is moved, with what is in it', () => {
  const [ab, table, last] = document.body.blocks, op: Op = { path: ['body'], move: 3, count: 1, to: 0 };
  const { body } = apply(document, op);
  expect(body.blocks).toEqual([table, ab, last]);
  expect(body.blocks[0]).toBe(table);
  expect(apply(document, { path: ['body'], move: 1, count: 1, to: 1 })).toBe(document);
  for (const [move, count, to] of [[0, 1, 7], [5, 3, 0], [-1, 1, 0]] as const) expect(() => apply(document, { path: ['body'], move, count, to })).toThrow(RangeError);
  // A cell of the table is found again, and so is every place.
  expect(mapPath(CELL, op)).toEqual(CELL.with(1, 0));
  for (let offset = 0; offset < textLength(document.body); offset++) {
    const now = mapPosition({ path: ['body'], offset }, op)!, before = embedAt(document.body, offset);
    if (before) expect(embedAt(body, now.offset)).toBe(before);
  }
  // Who has to know which letters come and go is told.
  const told = inLetters(document, [op, { path: ['title'], set: 'y' }]);
  expect(told.map((one) => Object.keys(one))).toEqual([['path', 'delta'], ['path', 'set']]);
  expect(applyAll(document, told)).toEqual({ ...document, title: 'y', body });
});
