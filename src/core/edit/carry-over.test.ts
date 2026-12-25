import { expect, test } from 'vitest';
import { richText } from '../text/text.ts';
import { carryOver } from './carry-over.ts';
import { decodeChanges, encodeChanges } from './binary/index.ts';
import { Replica } from './replica.ts';

const START = { list: ['a', 'b', 'c'], body: richText('Hello world') };
const type = (at: number, insert: string) => ({ path: ['body'], delta: [...(at ? [{ retain: at }] : []), { insert }] });

test('a history is shortened, and someone who was away brings over what they did', () => {
  const [ann, bob, eve] = [1, 2, 3].map((client) => new Replica(START, { client, epoch: 100 })) as [Replica<typeof START>, Replica<typeof START>, Replica<typeof START>];
  ann.commit([type(5, ' dear'), { path: ['list'], at: 0, remove: 1, insert: [] }]);
  eve.merge(ann.changes());
  // Eve goes away. Bob does something else, and then all who are there begin anew.
  bob.merge(ann.changes());
  bob.commit([type(0, 'Bob: ')]);
  eve.commit([type(16, '!'), { path: ['list'], at: 1, remove: 0, insert: ['x'] }]);
  const history = bob.changes(), document = bob.document;
  const [ann2, bob2] = [11, 12].map((client) => new Replica(document, { client, epoch: 101 })) as [Replica<typeof START>, Replica<typeof START>];
  ann2.commit([type(5, 'again '), { path: ['list'], at: 0, remove: 0, insert: ['new'] }]);

  // What she did is about another document, and is not taken for something about this one.
  const [late] = eve.changes({ 1: 1, 2: 1 });
  for (const { refused } of [ann2.merge([late!]), bob2.merge([late!]), eve.merge(ann2.changes())]) {
    expect(refused).toEqual([{ change: expect.anything(), reason: expect.stringContaining('another document') }]);
  }
  expect([ann2.incomplete, bob2.incomplete]).toEqual([false, false]);

  const old = new Replica(START, { epoch: 100 }), fresh = new Replica(document, { client: 13, epoch: 101 });
  old.merge(history);
  const { change, refused } = carryOver([late!], old, fresh);
  expect(refused).toEqual([]);
  ann2.merge([change]);
  bob2.merge(decodeChanges(encodeChanges([...ann2.changes()])));
  expect(ann2.document).toEqual({ list: ['new', 'b', 'x', 'c'], body: richText('Bob: again Hello dear world!') });
  expect(bob2.document).toEqual(ann2.document);
  expect(() => carryOver([], old, ann2)).toThrow(TypeError);
});

test('changes to a document that has an epoch wait where there is none', () => {
  const [ann, bob] = [new Replica(START, { client: 1, epoch: 100 }), new Replica(START, 2)];
  ann.commit([type(0, 'x')]);
  expect(bob.merge(ann.changes())).toEqual({ ops: [], refused: [] });
  expect(bob.incomplete).toBe(true);
});
