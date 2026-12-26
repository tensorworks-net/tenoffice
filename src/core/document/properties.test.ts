import { expect, test } from 'vitest';
import { applyAll } from './op.ts';
import { setProperties, stampProperties } from './properties.ts';

const start = { properties: { author: 'b', custom: { x: 1, y: 2 } } };

test('only what is another then is changed', () => {
  expect(setProperties(start, 7, { title: 'a', author: 'b', custom: { x: null, z: true } })).toEqual({
    ops: [{ path: ['properties', 'title'], set: 'a' }, { path: ['properties', 'custom', 'x'], set: undefined }, { path: ['properties', 'custom', 'z'], set: true }], selection: 7,
  });
});

test('who saved it, and when', () => {
  const once = applyAll(start, stampProperties(start, undefined, 'Ann', new Date('2024-01-02T03:04:05.678Z')).ops);
  expect(once.properties).toMatchObject({ modified: '2024-01-02T03:04:05Z', created: '2024-01-02T03:04:05Z', lastAuthor: 'Ann', revision: 1 });
  const again = applyAll(once, stampProperties(once, undefined, 'Bob', new Date('2024-02-03T00:00:00Z')).ops);
  expect(again.properties).toMatchObject({ modified: '2024-02-03T00:00:00Z', created: '2024-01-02T03:04:05Z', lastAuthor: 'Bob', revision: 2 });
});
