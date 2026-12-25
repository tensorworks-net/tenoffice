import { expect, test } from 'vitest';
import { applyAll } from '../../document/op.ts';
import { Draft } from './draft.ts';

const become = (from: string, to: string) => {
  const document = { list: [...from] }, draft = new Draft(document);
  draft.become(['list'], [...to]);
  expect(applyAll(document, draft.ops).list.join('')).toBe(to);
  expect(draft.document.list.join('')).toBe(to);
  return draft;
};

test('a list becomes another by changing only its middle', () => {
  expect(become('abcde', 'abxde').ops).toEqual([{ path: ['list'], at: 2, remove: 1, insert: ['x'] }]);
  expect(become('abc', 'abc').ops).toEqual([]);
  expect(become('aaa', 'aaaa').ops).toEqual([{ path: ['list'], at: 3, remove: 0, insert: ['a'] }]);
  become('', 'ab');
  become('ab', '');
});

test('what only goes elsewhere is moved, and its place is known', () => {
  for (const [to, was, is] of [['acdeb', 1, 4], ['deabc', 3, 0], ['adebc', 4, 2], ['bacde', 0, 1]] as const) expect(become('abcde', to).now(['list', was])).toEqual(['list', is]);
});

test('a property comes with what it is a property of, and is not said twice', () => {
  const draft = new Draft<{ line?: { width?: number; dash?: string } }>({});
  draft.set(['line', 'width'], 2);
  draft.set(['line', 'width'], 2);
  draft.patch(['line'], { dash: 'dot', width: undefined });
  expect(draft.ops).toEqual([{ path: ['line'], set: { width: 2 } }, { path: ['line', 'dash'], set: 'dot' }, { path: ['line', 'width'], set: undefined }]);
});

test('things that stay the same ones are only changed where they differ', () => {
  const document = { shapes: [{ id: 'a', size: { x: 1, y: 2 }, children: [{ id: 'c' }] }, { id: 'b' }] }, draft = new Draft<unknown>(document);
  draft.turn(['shapes'], [{ id: 'a', size: { x: 1, y: 3 }, children: [{ id: 'c' }, { id: 'd' }] }, { id: 'b' }]);
  expect(draft.ops).toEqual([{ path: ['shapes', 0, 'size', 'y'], set: 3 }, { path: ['shapes', 0, 'children'], at: 1, remove: 0, insert: [{ id: 'd' }] }]);
});

test('what becomes another kind of thing is set as a whole, or two people could leave it with both kinds', () => {
  const turned = (from: object, to: object): unknown => { const draft = new Draft({ it: from }); draft.turn(['it'], to); return draft.ops; };
  expect(turned({ preset: 'rect' }, { custom: { paths: [] } })).toEqual([{ path: ['it'], set: { custom: { paths: [] } } }]);
  expect(turned({ rgb: 'FF0000', changes: [] }, { theme: 'accent1' })).toEqual([{ path: ['it'], set: { theme: 'accent1' } }]);
  expect(turned({ type: 'none' }, { type: 'solid', color: { rgb: '000000' } })).toEqual([{ path: ['it'], set: { type: 'solid', color: { rgb: '000000' } } }]);
  expect(turned({ width: 1, cap: 'flat' }, { width: 2, join: 'round' })).toEqual([{ path: ['it', 'width'], set: 2 }, { path: ['it', 'cap'], set: undefined }, { path: ['it', 'join'], set: 'round' }]);
});
