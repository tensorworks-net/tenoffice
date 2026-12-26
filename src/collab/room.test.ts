// What a room does with those who do not keep to the rules, or cannot keep up.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { decodeChanges, encodeChanges } from '../core/edit/binary/index.ts';
import type { Change } from '../core/edit/change.ts';
import { Editor } from '../core/edit/editor.ts';
import type { Op } from '../core/document/op.ts';
import { pair } from './connection.ts';
import { pack, unpack, type Blobs } from './message.ts';
import { Room, type Guest, type RoomOptions } from './room.ts';
import { memoryStorage } from './storage.ts';
import { START, type Page } from './testing.ts';
import { speaks, type FromRoom, type ToRoom } from './words.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const wait = (ms = 200) => vi.advanceTimersByTimeAsync(ms);

async function open(options: Partial<RoomOptions<Page>> = {}) {
  const refused: string[] = [];
  const opening = Room.open<Page>({
    storage: memoryStorage(), original: () => START, every: 5,
    refused: (person, all) => void refused.push(...all.map(({ reason }) => `${person}: ${reason}`)), ...options,
  });
  void opening.catch(() => {}); // or it counts as nobody's until the time has gone by
  await wait(10);
  return { room: await opening, refused };
}

// Somebody who says what they want, and writes down what they hear.
async function join(room: Room<Page>, guest: Guest, isBusy?: () => boolean) {
  const [near, far] = pair(), heard: FromRoom[] = [], came: Change[] = [], state = { isOpen: true };
  near.onmessage = (message) => {
    const { head, parts } = unpack(message);
    heard.push(head);
    came.push(...parts('changes').flatMap(decodeChanges));
  };
  near.onclose = () => { state.isOpen = false; };
  if (isBusy) Object.defineProperty(far, 'isBusy', { get: isBusy });
  room.join(far, guest);
  const say = async (head: ToRoom, blobs?: Blobs): Promise<void> => { near.send(pack(head, blobs)); await wait(20); };
  await say({ hello: { speaks: speaks({}), version: {} } });
  const { epoch } = heard[0]!.welcome!;
  const editor = (client: number): Editor<Page> => new Editor(START, { epoch, client });
  return { near, heard, came, state, say, editor, send: (changes: readonly Change[]) => say({}, { changes: [encodeChanges(changes)] }) };
}

const PUT: Op = { path: ['body'], delta: [{ insert: 'x' }] };
const [WRONG] = (() => {                    // letters where there is no text
  const editor = new Editor({ ...START, title: START.body } as Page, { epoch: 7, client: 1000 });
  editor.apply({ path: ['title'], delta: [{ insert: 'x' }] });
  return editor.changes()[0]!.ops;
})() as [Change['ops'][number]];
const list = (...insert: string[]): Op => ({ path: ['list'], at: 0, remove: 0, insert });

test('nobody can write in the name of somebody else', async () => {
  const { room, refused } = await open(), ann = await join(room, { person: 'ann' }), bob = await join(room, { person: 'bob' });
  const editor = ann.editor(1000);
  editor.apply(PUT);
  await ann.send(editor.changes());
  expect([room.personOf(1000), room.document.body]).toEqual(['ann', editor.document.body]);

  editor.apply(PUT);
  await bob.send(editor.changes({ 1000: 1 }));
  const server = bob.editor(1);
  server.apply(PUT);
  await bob.send(server.changes());
  const reason = 'It is made with the number of somebody else';
  expect(refused).toEqual([`bob: ${reason}`, `bob: ${reason}`]);
  expect(bob.heard.at(-1)!.refused).toEqual([[1, 1, reason]]);
  expect(ann.came).toHaveLength(0);
  expect(bob.came).toHaveLength(1);
});

test('who may only read gets everything and changes nothing', async () => {
  const { room, refused } = await open(), ann = await join(room, { person: 'ann' }), bob = await join(room, { person: 'bob', mayWrite: false });
  const [one, two] = [ann.editor(1000), bob.editor(2000)];
  one.apply(PUT);
  two.apply(PUT);
  await ann.send(one.changes());
  await bob.send(two.changes());
  expect(bob.heard[0]!.welcome!.mayWrite).toBe(false);
  expect(refused).toEqual(['bob: They may only read']);
  expect([bob.came.length, ann.came.length, room.document.body]).toEqual([1, 0, one.document.body]);
});

test('what does not fit is refused, and whoever goes on with it has to go', async () => {
  const { room, refused } = await open(), eve = await join(room, { person: 'eve' });
  await eve.send([{ client: 3000, seq: 1, after: {}, ops: [WRONG] }]);
  expect(refused).toHaveLength(1);
  expect([eve.state.isOpen, room.personOf(3000), room.document]).toEqual([true, undefined, START]);
  await eve.send([{ client: 3001, seq: 5, after: {}, ops: [WRONG] }]); // where is what came before it?
  expect(refused).toHaveLength(2);
  for (let i = 0; i < 20; i++) await eve.send([{ client: 4000 + i, seq: 1, after: { 77: 3 }, ops: [WRONG] }]);
  expect([eve.state.isOpen, room.document, room.guests]).toEqual([false, START, []]);
});

test('messages that are none end the connection and nothing else', async () => {
  const { room } = await open(), ann = await join(room, { person: 'ann' });
  const bad: Uint8Array[] = [
    new Uint8Array(), new Uint8Array([9, 9, 9, 9, 9]), pack([] as unknown as object), pack({}, { changes: [new Uint8Array([200, 1, 2, 3])] }),
  ];
  for (const message of bad) {
    const eve = await join(room, { person: 'eve' });
    eve.near.send(message);
    await wait(20);
    expect(eve.state.isOpen).toBe(false);
  }
  const strange: unknown[] = [{ hello: 7 }, { hello: { version: { a: 'b' } } }, { sign: { client: 1e999 } }, { sign: 'x' }, { sign: { client: 1, time: 1 } }, { constructor: 1 }];
  for (const head of strange) await (await join(room, { person: 'eve' })).say(head as ToRoom);
  expect(room.document).toEqual(START);
  expect([ann.state.isOpen, ann.heard.flatMap(({ signs = [] }) => signs)]).toEqual([true, []]);
});

test('who sends too much at once is asked to wait, and who sends what is too big is told that nobody takes it', async () => {
  const { room } = await open({ limits: { atOnce: 14_000, perSecond: 1000, message: 3000 } }), eve = await join(room, { person: 'eve' });
  const editor = eve.editor(3000);
  for (let i = 0; i < 20; i++) {
    editor.apply(list(`${i}`));
    await eve.send(editor.changes({ 3000: i }));
  }
  const waits = eve.heard.flatMap(({ wait = [] }) => wait), stored = eve.heard.findLast(({ stored }) => stored)!.stored![0]![1];
  expect([stored > 5, stored < 15, waits.length > 0, waits.every((time) => time > 0 && time <= 14_000)]).toEqual([true, true, true, true]);
  expect(room.document.list).toHaveLength(2 + stored);
  for (let i = 0; i < 5; i++) { await wait(10_000); await eve.say({}); }
  await eve.send(editor.changes({ 3000: stored }));
  expect(room.document.list).toHaveLength(22);
  eve.near.send(new Uint8Array(3001));
  await wait(20);
  expect(eve.heard.at(-1)!.refused).toEqual([[0, 0, 'It is more than there may be in one message']]);
});

// ---- somebody who does a lot at once ----

// Each look at the clock takes a while, so others have their turn after each change.
async function pasting() {
  let time = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => (time += 15));
  const storage = memoryStorage(), { room } = await open({ storage });
  const [ann, bob, cathy] = [await join(room, { person: 'ann' }), await join(room, { person: 'bob' }), await join(room, { person: 'cathy' })];
  const editor = bob.editor(3000);
  for (let i = 0; i < 40; i++) editor.apply(list(`${i}`));
  const letters = ann.editor(2000);
  letters.apply(PUT);
  bob.near.send(pack({}, { changes: [encodeChanges(editor.changes())] }));
  const heardOf = (): number[] => [...new Set(cathy.came.map(({ client }) => client))];
  return { room, storage, ann, bob, cathy, editor, letters, heardOf, isHalf: () => room.document.list.length > 2 && room.document.list.length < 42 };
}
afterEach(() => void vi.restoreAllMocks());

test('while a room takes in a lot of one person it takes and tells what others write, and nobody sees half of it', async () => {
  const { ann, letters, cathy, heardOf, isHalf } = await pasting();
  await vi.advanceTimersByTimeAsync(5);
  ann.near.send(pack({}, { changes: [encodeChanges(letters.changes())] }));
  await vi.advanceTimersByTimeAsync(10);
  expect([isHalf(), heardOf()]).toEqual([true, [2000]]);
  await wait();
  expect([heardOf(), cathy.came.length]).toEqual([[2000, 3000], 41]);
});

test('who wants to make a file of the document waits until all of it is there', async () => {
  const { room, isHalf } = await pasting();
  await vi.advanceTimersByTimeAsync(5);
  expect(isHalf()).toBe(true);
  let length = 0;
  void room.settle().then(() => { length = room.document.list.length; });
  await wait();
  expect(length).toBe(42);
});

test('what the server writes meanwhile goes out behind it, for it builds on what is there', async () => {
  const { room, cathy } = await pasting();
  await vi.advanceTimersByTimeAsync(5);
  room.editor.apply(PUT);
  await vi.advanceTimersByTimeAsync(10);
  expect(cathy.came).toEqual([]);
  await wait();
  expect(cathy.came.map(({ client }) => client).slice(-1)).toEqual([1]);
  expect(cathy.came).toHaveLength(41);
});

test('if they are gone before the end, or the server is, there is all of it or nothing', async () => {
  const { room, bob, isHalf, storage } = await pasting();
  // What a server finds that starts again now.
  const found = async (): Promise<number> => {
    const copy = memoryStorage();
    for (const name of await storage.names()) await copy.write(name, (await storage.read(name))!);
    return (await open({ storage: copy })).room.document.list.length;
  };
  await vi.advanceTimersByTimeAsync(5);
  expect([isHalf(), await found()]).toEqual([true, 2]);
  bob.near.close();
  await wait();
  expect([room.document.list.length, await found()]).toEqual([42, 42]);
});

test('who is too slow gets nothing for a while, and then all of it once', async () => {
  let isBusy = false;
  const { room } = await open(), ann = await join(room, { person: 'ann' }), bob = await join(room, { person: 'bob' }, () => isBusy);
  const editor = ann.editor(1000), copy = bob.editor(2000);
  isBusy = true;
  for (let i = 0; i < 10; i++) {
    editor.apply(list(`${i}`));
    await ann.send(editor.changes({ 1000: i }));
  }
  expect([bob.came.length, ann.heard.at(-1)!.stored]).toEqual([0, [[1000, 10]]]);
  isBusy = false;
  await wait(2000);
  expect(copy.merge(bob.came)).toEqual([]);
  expect([bob.came.length, copy.document]).toEqual([10, editor.document]);
});

test('who says nothing any more is gone', async () => {
  const { room } = await open(), ann = await join(room, { person: 'ann' }), bob = await join(room, { person: 'bob' });
  for (let i = 0; i < 6; i++) {
    await wait(10_000);
    await ann.say({});
  }
  expect([room.guests, ann.state.isOpen, bob.state.isOpen]).toEqual([['ann'], true, false]);
});

test('one document has one room', async () => {
  const storage = memoryStorage(), { room } = await open({ storage });
  await expect(open({ storage })).rejects.toThrow('open in another room');
  await room.close();
  expect(await room.closed).toBeUndefined();
  expect((await open({ storage })).room.document).toEqual(START);
});

test('if this version would refuse what another has stored, the room does not open, and leaves it as it is', async () => {
  const storage = memoryStorage(), { room } = await open({ storage });
  room.editor.apply(list('x'));
  await room.close();
  const before = await Promise.all((await storage.names()).map((name) => storage.read(name)));
  await expect(open({ storage, edit: (document, options) => new Editor(document, { ...options, fits: () => false }) })).rejects.toThrow('do not go with this document');
  expect(await Promise.all((await storage.names()).map((name) => storage.read(name)))).toEqual(before);
  expect((await open({ storage })).room.document).toEqual(room.document);
});
