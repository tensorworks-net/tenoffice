// How much memory a room takes for what one person brings in, against what it counts for that (`sizeOf`, `costOf` in src/collab):
//
//   ./dev light node --expose-gc test/room.memory.ts [part of a name…]
//
// What is counted has to be more, whatever it is, or the limit of a room would be none. Somebody who means harm looks for what
// is little to send and a lot to keep.
import { pair, Room, memoryStorage, type Limits } from '../src/collab/index.ts';
import { pack, unpack } from '../src/collab/message.ts';
import { speaks, type FromRoom } from '../src/collab/words.ts';
import type { Op } from '../src/core/document/op.ts';
import { encodeChanges } from '../src/core/edit/binary/index.ts';
import { Editor } from '../src/core/edit/editor.ts';
import { paragraph, richText } from '../src/core/text/text.ts';

const wanted = process.argv.slice(2), ALL = 60e6, LENGTH = 20_000;
const limits: Partial<Limits> = { inAll: ALL, atOnce: Infinity, perSecond: Infinity, message: Infinity, things: Infinity };
const START = { body: richText([paragraph('x'.repeat(LENGTH))]), list: ['a'] as unknown[], props: {} as Record<string, unknown> };
type Page = typeof START;

const body = (...delta: object[]): Op => ({ path: ['body'], delta: delta as never });
const put = (...insert: unknown[]): Op => ({ path: ['list'], at: 0, remove: 0, insert });
// One edit after the other, by how many there were.
const WAYS: Readonly<Record<string, (i: number, editor: Editor<Page>) => Op | undefined>> = {
  'letters, one behind the other': (i) => body({ retain: i }, { insert: 'y' }),
  'letters, each somewhere else': (i) => body({ retain: (i * 7919) % LENGTH }, { insert: 'y' }),
  'letters that are taken away again': (i) => body({ retain: 5 }, i % 2 ? { delete: 1 } : { insert: 'y' }),
  'a hundred letters, bold': (i) => body({ retain: (i * 7919) % LENGTH }, { insert: 'y'.repeat(100), props: { bold: true } }),
  'every other letter bold in one go, then all of them again and again': (i) =>
    i ? body({ retain: LENGTH, props: { size: i } }) : body(...Array.from({ length: LENGTH / 2 }, () => [{ retain: 1 }, { retain: 1, props: { bold: true } }]).flat()),
  'the same property over and over': (i) => ({ path: ['props', 'x'], set: i }),
  'another property each time': (i) => ({ path: ['props', `x${i}`], set: i }),
  'items of a list': (i) => put(i),
  'lists of nothing': () => put(Array.from({ length: 1000 }, () => [])),
  'lists of null': () => put(Array.from({ length: 1000 }, () => null)),
  'objects with one key': () => put(Array.from({ length: 1000 }, (_, i) => ({ x: i }))),
  'long texts': (i) => put(String(i).padEnd(10_000, 'é')),
  'files': (i) => ({ path: ['props', `file${i}`], set: new Uint8Array(1e6) }),
  'everything deleted and brought back, in ten thousand pieces': (i, editor) => {
    if (!i) return body(...Array.from({ length: LENGTH / 2 }, (_, i) => [{ retain: 1 }, { retain: 1, props: { size: i } }]).flat());
    if (i % 2) return body({ delete: LENGTH });
    editor.undo();
    return undefined;
  },
  'ten thousand words that all look different, formatted again and again': (i) =>
    i ? body({ retain: LENGTH, props: { size: i } }) : body(...Array.from({ length: LENGTH / 2 }, (_, i) => [{ retain: 1 }, { retain: 1, props: { size: i } }]).flat()),
  'a thousand items moved to and fro': (i) => (i ? { path: ['list'], move: 0, count: 1000, to: i % 2 ? 1000 : 0 } : put(...Array.from({ length: 2000 }, (_, i) => i))),
  'undone and done again': (i, editor) => {
    if (!i) return put('x');
    if (i % 2) editor.undo(); else editor.redo();
    return undefined;
  },
};

const memory = (): number => {
  globalThis.gc!();
  globalThis.gc!();
  const { heapUsed, arrayBuffers } = process.memoryUsage();
  return heapUsed + arrayBuffers;
};
const pause = (ms = 0): Promise<void> => new Promise((done) => { setTimeout(done, ms); });

if (!globalThis.gc) throw new Error('This needs --expose-gc');
for (const [name, way] of Object.entries(WAYS)) {
  if (wanted.length && !wanted.some((part) => name.includes(part))) continue;
  const room = await Room.open<Page>({ storage: { ...memoryStorage(), append: async () => {} }, original: () => START, every: 1, limits });
  const [near, far] = pair(), client = 1000;
  let isFull = false, epoch = 0, stored = 0, sent = 0, answered = (_wait: number): void => {};
  near.onmessage = (message) => {
    const { welcome, refused, stored: counts, wait } = unpack(message).head as FromRoom;
    epoch = welcome?.epoch ?? epoch;
    isFull ||= refused !== undefined;
    for (const [whose, count] of counts ?? []) if (whose === client) stored = count;
    if (counts || refused || wait !== undefined) answered(wait ?? 0);
  };
  near.onclose = () => { isFull = true; answered(0); }; // whoever goes on when there is no room left has to go
  room.join(far, { person: 'eve' });
  room.join(pair()[1], { person: 'bob' }); // while somebody else is here the history is not begun anew
  near.send(pack({ hello: { speaks: speaks({}), version: {} } }));
  while (!epoch) await pause(5);
  let editor: Editor<Page> | undefined = new Editor<Page>(START, { epoch, client });
  const before = memory(), end = performance.now() + 30_000;
  let i = 0;
  const round = async (): Promise<void> => {
    // The room may have taken only some of the last ones, and then those that are left are sent again.
    for (let more = (editor!.version[client] ?? 0) === stored ? 100 : 0; more; more--) {
      const op = way(i++, editor!);
      if (op) editor!.apply(op, { join: 'x' });
    }
    const message = pack({}, { changes: [encodeChanges(editor!.changes({ [client]: stored, [epoch]: 1 }))] }), answer = new Promise<number>((done) => { answered = done; });
    near.send(message);
    sent += message.length;
    await pause(Math.min(await answer, 500));
  };
  while (!isFull && performance.now() < end) await round(); // which leaves nothing behind that would be counted
  const own = room.editor.version[client] ?? 0;
  editor = undefined;
  await pause(200);
  const taken = memory() - before;
  console.log(`${name.padEnd(70)} ${(taken / 1e6).toFixed(1).padStart(7)} MB of ${isFull ? (ALL / 1e6).toFixed(0) : 'less than that'}, with ${own} changes in ${(sent / 1e6).toFixed(2)} MB${taken > ALL ? '   TOO MUCH' : ''}`);
  await room.close();
}
process.exit();
