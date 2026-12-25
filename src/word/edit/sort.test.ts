import { expect, test } from 'vitest';
import { dice } from '../../../test/dice.ts';
import { applyAll } from '../../core/document/op.ts';
import { paragraph } from '../../core/text/text.ts';
import { moves, sort } from './sort.ts';
import { at, document, done, table } from './testing.ts';

const rows = document([table([['name', 'n'], ['b', '10'], ['c', '9'], ['a', '1,000.5'], ['d', '']])]);

test('rows by a column, the heading stays', () => {
  const by = (...keys: Parameters<typeof sort>[2]) => done(rows, sort(rows, at(rows, '|name'), keys, { header: true })).text;
  expect(by({ column: 0 })).toBe('[name|n / a|1,000.5 / b|10 / c|9 / d|]\n');
  expect(by({ column: 1, type: 'number' })).toBe('[name|n / c|9 / b|10 / a|1,000.5 / d|]\n');
  expect(by({ column: 1, type: 'number', descending: true })).toBe('[name|n / a|1,000.5 / b|10 / c|9 / d|]\n');
});

test('rows are moved, and no more than need be', () => {
  expect(sort(rows, at(rows, '|name'), [{ column: 0 }], { header: true }).ops).toEqual([{ path: ['body', 0, 'rows'], move: 3, count: 1, to: 1 }]);
});

test('only the selected rows, and none with merged cells', () => {
  const start = document([table([['c'], ['b'], ['a']])]);
  expect(done(start, sort(start, at(start, '[c', 'b]'), [{}])).text).toBe('[b / c / a]\n');
  const merged = document([table([[{ text: 'b', props: { merge: 'start' } }, 'x'], [{ props: { merge: 'continue' } }, 'a']])]);
  expect(sort(merged, at(merged, '|x'), [{ column: 1 }]).ops).toEqual([]);
});

test('the same cells are selected afterwards, and what is in one stays so', () => {
  const start = document([table([['long'], ['b'], ['a']])]), cells = done(start, sort(start, at(start, '[long', 'a]'), [{}]));
  expect([cells.selection.anchor, cells.selection.focus]).toEqual([{ path: ['body', 0, 'rows', 0, 'cells', 0, 'content'], offset: 0 }, { path: ['body', 0, 'rows', 2, 'cells', 0, 'content'], offset: 5 }]);
  const inner = document([table([[{ blocks: [table([['z']]), paragraph('')] }], ['a']])]), deep = ['body', 0, 'rows', 0, 'cells', 0, 'content', 0, 'rows', 0, 'cells', 0, 'content'];
  const after = done(inner, sort(inner, { anchor: { path: ['body'], offset: 0 }, focus: { path: deep, offset: 1 } }, [{}]));
  expect(after.selection.focus).toEqual({ path: deep.with(3, 1), offset: 1 });
});

test('paragraphs, by what is between tabs too', () => {
  const start = document('one\t3\ntwo\t1\nthree\t2');
  expect(done(start, sort(start, at(start, '[one\t3\ntwo\t1\nthree\t2]'), [{}])).text).toBe('one\t3\nthree\t2\ntwo\t1');
  expect(done(start, sort(start, at(start, '[one\t3\ntwo\t1\nthree\t2]'), [{ column: 1, type: 'number', descending: true }])).text).toBe('one\t3\nthree\t2\ntwo\t1');
  const ends = document([paragraph('b', { section: {} }), paragraph('a')]);
  expect(sort(ends, at(ends, '[b\na]'), [{}]).ops).toEqual([]);
});

test('moves put any list in any order', () => {
  const roll = dice(7);
  for (let round = 0; round < 200; round++) {
    const list = Array.from({ length: roll(12) }, (_, i) => i), sorted = [...list];
    for (let i = sorted.length - 1; i > 0; i--) {
      const j = roll(i + 1);
      [sorted[i], sorted[j]] = [sorted[j]!, sorted[i]!];
    }
    expect(applyAll({ list: ['x', ...list] }, moves(['list'], 1, sorted)).list).toEqual(['x', ...sorted]);
  }
});
