import { expect, test } from 'vitest';
import type { Op } from '../document/op.ts';
import { plainText, richText } from '../text/text.ts';
import { decodeChanges, encodeChanges } from './binary/index.ts';
import type { Change } from './change.ts';
import { Replica } from './replica.ts';

const START = { title: 'x', body: richText('one') };
const type = (who: Replica<typeof START>, text: string): Change => who.commit([{ path: ['body'], delta: [{ insert: text }] }]).changes[0]!;
const title = (set: string): Op => ({ path: ['title'], set });
const all = (...clients: number[]) => clients.map((client) => new Replica(START, client));

test('a change names only those whose makers did not know of each other', () => {
  const [ann, bob, carl, dora] = all(1, 2, 3, 4) as [Replica<typeof START>, Replica<typeof START>, Replica<typeof START>, Replica<typeof START>];
  type(ann, 'a');
  bob.merge(ann.changes());
  expect(type(bob, 'b').after).toEqual({ 1: 1 });
  expect(type(carl, 'c').after).toEqual({});
  for (const one of [ann, bob, carl]) dora.merge(one.changes());
  expect(type(dora, 'd').after).toEqual({ 2: 1, 3: 1 }); // Bob knew of Ann
  type(ann, 'a');
  dora.merge(ann.changes());
  expect(type(dora, 'd').after).toEqual({ 1: 2 });
});

test('what someone knows by others makes their change the later one, and is waited for', () => {
  const [ann, bob, carl] = all(9, 2, 1) as [Replica<typeof START>, Replica<typeof START>, Replica<typeof START>];
  for (const name of ['a', 'b', 'c']) ann.commit([title(name)]);
  bob.merge(ann.changes());
  type(bob, 'b');
  carl.merge(bob.changes());
  carl.commit([title('carl')]);
  const late = new Replica(START, 5);
  late.merge([...carl.changes({ 9: 3, 2: 1 }), ...bob.changes({ 9: 3 })]);
  expect([late.document.title, late.incomplete]).toEqual(['x', true]);
  late.merge(ann.changes());
  expect([late.document, late.incomplete]).toEqual([carl.document, false]);
  expect(late.document.title).toBe('carl');
});

test('nobody says twice how much they know, however the letters are cut', () => {
  const [ann, bob] = all(1, 2) as [Replica<typeof START>, Replica<typeof START>];
  for (const letter of 'abc') type(ann, letter);
  bob.merge(ann.changes());
  const write = (seq: number, after: Change['after']): Change =>
    ({ client: 3, seq, after, ops: [{ object: '/body', after: seq > 1 ? [3, seq - 1] : null, before: [0, 0], write: [{ insert: 'x' }] }] });
  const stretch: Change = { ...write(1, { 1: 2 }), typed: 'xx', heard: [[1, 1, 2]] };
  expect(ann.merge([stretch]).refused).toHaveLength(1);
  expect(bob.merge([write(1, { 1: 2 }), write(2, {}), write(3, { 1: 2 })]).refused).toMatchObject([{ change: { seq: 3 } }]);
});

test('a document that a thousand people have had open one after the other is opened at once', () => {
  const changes: Change[] = [];
  for (let i = 0; i < 1000; i++) {
    changes.push({ client: 1e9 + i, seq: 1, after: i ? { [1e9 + i - 1]: 4 } : {}, ops: [{ object: '/body', after: null, before: [0, 0], write: [{ insert: 'x' }] }], typed: 'yes' });
  }
  expect(encodeChanges(changes).length).toBeLessThan(40_000);
  const start = performance.now(), last = new Replica(START, 1);
  last.merge(changes);
  expect(plainText(last.document.body)).toHaveLength(4003);
  expect(type(last, 'z').after).toEqual({ [1e9 + 999]: 4 });
  expect(performance.now() - start).toBeLessThan(2000); // some 0.1 s; 3 s when everyone named all others
});

test('a change can say nothing but what it knows, and those who come after name only that', () => {
  const [ann, bob, carl, server] = all(1, 2, 3, 4) as [Replica<typeof START>, Replica<typeof START>, Replica<typeof START>, Replica<typeof START>];
  for (const one of [ann, bob, carl]) {
    type(one, 'x');
    server.merge(one.changes());
  }
  const known = server.acknowledge();
  expect(known).toEqual({ client: 4, seq: 1, after: { 1: 1, 2: 1, 3: 1 }, ops: [] });
  ann.merge(server.changes());
  expect(type(ann, 'y').after).toEqual({ 4: 1 });
  server.merge(ann.changes());
  expect(server.document).toEqual(ann.document);
  bob.merge(decodeChanges(encodeChanges(server.changes())));
  expect(bob.document).toEqual(ann.document);
});

test('who does not want to wait refuses what builds on something that is not here', () => {
  const [ann, bob] = all(1, 2) as [Replica<typeof START>, Replica<typeof START>], server = new Replica(START, { client: 3, waits: false });
  type(ann, 'a');
  bob.merge(ann.changes());
  const late = type(bob, 'b');
  expect(server.merge([late]).refused).toMatchObject([{ change: { client: 2 }, reason: expect.stringContaining('not here') }]);
  expect(server.incomplete).toBe(false);
  expect(server.merge(bob.changes()).refused).toEqual([]);
  expect(server.document).toEqual(bob.document);
});
