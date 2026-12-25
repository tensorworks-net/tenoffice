import { expect, test } from 'vitest';
import type { Op } from '../document/op.ts';
import { paragraph, plainText, richText } from '../text/text.ts';
import type { Change } from './change.ts';
import { Replica } from './replica.ts';
import { singles } from './testing.ts';
import { countOf, partOf } from './typing.ts';

const START = { body: richText([paragraph('one'), paragraph('two')]) };
const body = (...delta: object[]): Op => ({ path: ['body'], delta: delta as never });
const type = (who: Replica<typeof START>, at: number, text: string): void => {
  for (const [i, letter] of [...text].entries()) who.commit([body({ retain: at + i }, { insert: letter })]);
};
const text = ({ document }: Replica<typeof START>): string => plainText(document.body);

test('what someone types is one element until something is done to a part of it', () => {
  const me = new Replica(START, 1);
  type(me, 1, 'typing');
  const [stretch, ...others] = me.changes();
  expect(others).toEqual([]);
  expect(stretch).toMatchObject({ client: 1, seq: 1, typed: 'yping' });
  expect(me.version).toEqual({ 1: 6 });
  me.toggle([[1, 2, 3]], true);
  expect(text(me)).toBe('otngne\ntwo');
  expect(me.changes().map(({ seq, typed }) => [seq, typed])).toEqual([[1, undefined], [2, 'pi'], [5, 'g'], [7, undefined]]);
  me.toggle([[1, 1, 6]], true);
  me.toggle([[1, 1, 6]], false);
  expect(text(me)).toBe('otypingne\ntwo');
});

test('it can be cut anywhere, come in any order, and in pieces that overlap', () => {
  const [ann, bob] = [new Replica(START, 1), new Replica(START, 2)];
  for (let i = 0; i < 4; i++) {
    type(ann, i * 2, 'ab');
    bob.merge(ann.changes(bob.version));
    type(bob, 9 + i * 5, 'xyz'); // at the end
    if (i % 2) ann.merge(bob.changes(ann.version));
  }
  ann.merge(bob.changes(ann.version));
  const whole = ann.changes();
  expect(whole).toHaveLength(2);
  const pieces = whole.flatMap((change): Change[] =>
    Array.from({ length: countOf(change) }, (_, i) => partOf(change, 1, i, Math.min(i + 3, countOf(change)))));
  for (const changes of [pieces, pieces.toReversed(), singles(whole).map((one) => partOf(one, one.start, 0))]) {
    const late = new Replica(START, 9);
    for (const change of changes) expect(late.merge([change]).refused).toEqual([]);
    expect([late.incomplete, late.document, late.version]).toEqual([false, ann.document, ann.version]);
    expect(singles(late.changes())).toEqual(singles(whole));
  }
});

test('someone can be told of a part of what is known', () => {
  const [ann, bob] = [new Replica(START, 1), new Replica(START, 2)];
  type(ann, 0, 'abcdef');
  bob.merge(ann.changes({}, { 1: 4 }));
  expect(text(bob)).toBe('abcdone\ntwo');
  bob.merge(ann.changes({ 1: 2 }));
  expect(bob.document).toEqual(ann.document);
});

test('letters that others typed at the same place, or formatted, are not taken for one’s own', () => {
  const [ann, bob] = [new Replica(START, 1), new Replica(START, 2)];
  type(ann, 3, 'ab');
  bob.merge(ann.changes());
  bob.commit([body({ retain: 3 }, { retain: 3, props: { bold: true } })]);
  type(bob, 5, 'x'); // plain
  type(ann, 5, 'cd');
  ann.merge(bob.changes());
  bob.merge(ann.changes());
  expect(bob.document).toEqual(ann.document);
  // Ann’s last letters are bold too, for she did not know that, and they stand in the middle of it.
  expect(ann.document.body.blocks[0]).toMatchObject({ content: [{ text: 'one', props: {} }, { text: 'abcd', props: { bold: true } }, { text: 'x', props: {} }] });
});

test('a letter of a million takes no longer than the first', () => {
  const change: Change = { client: 1, seq: 1, after: {}, ops: [{ object: '/body', after: null, before: [0, 0], write: [{ insert: 'x' }] }], typed: 'x'.repeat(1e6) };
  const me = new Replica(START, 2), start = performance.now();
  me.merge([change]);
  me.merge([{ client: 1, seq: 1e6 + 2, after: {}, ops: [{ undo: [[1, 5e5, 10]], off: true }] }]);
  expect(text(me)).toHaveLength(1e6 + 1 - 10 + 7);
  expect(performance.now() - start).toBeLessThan(2000);
});
