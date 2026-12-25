import { expect, test } from 'vitest';
import { applyAll } from './op.ts';
import { newId, setProps } from './patch.ts';

const start = { props: { name: 'x', size: 3, deep: { a: 1 } } as Record<string, unknown> };

test('one operation for each property that changes', () => {
  const ops = setProps(start, ['props'], { name: 'y', size: 3, deep: { a: 1 }, extra: true });
  expect(ops).toEqual([{ path: ['props', 'name'], set: 'y' }, { path: ['props', 'extra'], set: true }]);
});

test('null takes a property away, and is nothing for one that is not there', () => {
  expect(applyAll(start, setProps(start, ['props'], { name: null, other: null }))).toEqual({ props: { size: 3, deep: { a: 1 } } });
});

test('an object that is not there yet is made', () => {
  const ops = setProps(start, ['props', 'new'], { a: 1, b: null });
  expect(ops).toEqual([{ path: ['props', 'new'], set: { a: 1 } }]);
  expect(setProps(start, ['props', 'new'], { a: null })).toEqual([]);
});

test('new ids are not taken', () => {
  const used = {};
  const ids = Array.from({ length: 50 }, () => newId('n', used));
  expect(new Set(ids).size).toBe(50);
  expect(ids.every((id) => id.startsWith('n'))).toBe(true);
});
