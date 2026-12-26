import { expect, test } from 'vitest';
import { applyAll, type Path } from '../../document/op.ts';
import { random } from '../../edit/testing.ts';
import { richText } from '../../text/text.ts';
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

test('what a draft has given to anybody never changes, whatever comes after it', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const dice = random(seed), document = { a: [{ n: 0, in: { x: 0 } }, { n: 1, in: { x: 1 } }, { n: 2, in: { x: 2 } }], b: { text: richText('one') } }, draft = new Draft<unknown>(document);
    const given = [{ is: document as unknown, was: JSON.stringify(document) }], give = (is: unknown): void => { given.push({ is, was: JSON.stringify(is) }); };
    for (let i = 0; i < 25; i++) {
      const count = draft.get<readonly unknown[]>(['a'])!.length, at = dice(count), path: Path = [['a', at, 'in', 'x'], ['a', at, 'in'], ['a', at, 'n'], ['b', 'text']][dice(4)]!;
      const what = dice(6);
      if (what === 0) give(draft.document);
      else if (what === 1) give(draft.get(path.slice(0, 1 + dice(path.length))));
      else if (what === 2) draft.insert(['a'], at, [{ n: i, in: { x: i } }]);
      else if (what === 3 && count > 1) draft.remove(['a'], at);
      else if (path[0] === 'b') draft.add({ path, delta: [{ insert: 'x' }] });
      else draft.set(path, path.at(-1) === 'in' ? { x: i } : i % 5 ? i : undefined);
    }
    expect(draft.document, `seed ${seed}`).toEqual(applyAll<unknown>(document, draft.ops));
    for (const { is, was } of given) expect(JSON.stringify(is), `seed ${seed}`).toBe(was);
  }
});
