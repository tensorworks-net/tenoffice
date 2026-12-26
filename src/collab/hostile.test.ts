// Those who mean harm, or do it by mistake: a guest who sends anything, and a server that says anything. The others go on
// writing as if nothing had happened, and what somebody wrote is never gone.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { encodeChanges } from '../core/edit/binary/index.ts';
import type { Change } from '../core/edit/change.ts';
import { Editor } from '../core/edit/editor.ts';
import { pair, type Connection } from './connection.ts';
import { pack, unpack, type Blobs } from './message.ts';
import { Browser, doneWhile, Server, START, textOf, write, type Page } from './testing.ts';
import { speaks, type FromRoom } from './words.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const wait = (ms = 200) => vi.advanceTimersByTimeAsync(ms);
const during = <T>(promise: Promise<T>): Promise<T> => doneWhile(promise, () => wait(5));

// Not said to be compressed (1), for to find out that it is not takes time that these tests do not count.
const NO_DOCUMENT = new Uint8Array([0, 200, 3]);

async function here(server = new Server()) {
  const browsers = [new Browser(server, 'ann'), new Browser(server, 'bob')] as const;
  const [ann, bob] = [(await during(browsers[0].page())).link, (await during(browsers[1].page())).link];
  await wait();
  return { server, there: browsers[0], browsers, ann, bob };
}

describe('a guest', () => {
  // Joins as Eve and says it, and then looks whether Ann and Bob can still work.
  async function eve(does: (say: (head: unknown, blobs?: Blobs) => void, near: Connection, epoch: number) => void | Promise<void>, server = new Server()) {
    const { ann, bob } = await here(server), [near, far] = pair(), heard: FromRoom[] = [];
    let isOpen = true;
    near.onmessage = (message) => void heard.push(unpack(message).head);
    near.onclose = () => { isOpen = false; };
    server.room!.join(far, { person: 'eve' });
    const say = (head: unknown, blobs?: Blobs): void => near.send(pack(head as object, blobs));
    say({ hello: { speaks: speaks({}), version: {} } });
    await wait();
    const { document } = server.room!;
    await does(say, near, heard[0]!.welcome!.epoch);
    await wait();
    const after = server.room!.document;
    write(ann, 0, 'Ann ');
    write(bob, 11, '!');
    await wait();
    expect([ann, bob].map(({ editor, state }) => [editor!.document, state.isOnline, state.unsaved])).toEqual(Array(2).fill([server.room!.document, true, 0]));
    expect(textOf(server.room)).toMatch(/^Ann .*!/);
    return { heard, isOpen, near, didNothing: after === document, server, ann };
  }
  const changesOf = (epoch: number, client: number, count = 1): Change[] => {
    const editor = new Editor<Page>(START, { epoch, client });
    for (let i = 0; i < count; i++) editor.apply({ path: ['list'], at: 0, remove: 0, insert: [`eve ${i}`] });
    return editor.changes();
  };

  test('sends half a message, whatever half', async () => {
    const whole = pack({ sign: { client: 3000, time: 1 } }, { changes: [new Uint8Array([1, 2, 3])] });
    for (let length = 0; length < whole.length; length += 7) {
      expect(await eve((_, near) => near.send(whole.subarray(0, length)))).toMatchObject({ isOpen: false, didNothing: true });
    }
  });

  test('sends the same a thousand times', async () => {
    const { server } = await eve((say, _, epoch) => { for (let i = 0; i < 1000; i++) say({}, { changes: [encodeChanges(changesOf(epoch, 3000))] }); });
    expect(server.room!.document.list).toEqual(['eve 0', 'a', 'b']);
  });

  test('writes with a number that was only seen', async () => {
    const server = new Server(), browser = new Browser(server, 'carl');
    const { link } = await during(browser.page({ who: { name: 'Carl', color: '#1976d2' } }));
    await wait();
    const { client } = link.editor!, { heard } = await eve((say, _, epoch) => {
      say({ sign: { client, time: 1e15 } });
      say({}, { changes: [encodeChanges(changesOf(epoch, client))] });
    }, server);
    expect(heard.flatMap(({ refused = [] }) => refused)).toHaveLength(1);
    write(link, 0, 'Carl ');
    await wait();
    expect([textOf(server.room).slice(0, 5), link.state.unsaved, browser.lost]).toEqual(['Carl ', 0, []]);
  });

  test('knows of versions that there are not', async () => {
    const { didNothing, heard } = await eve((say, _, epoch) => {
      const [change] = changesOf(epoch, 3000);
      say({}, { changes: [encodeChanges([{ ...change!, after: { ...change!.after, 77: 1e9 } }, { ...change!, seq: 2 ** 40 }])] });
    });
    expect([didNothing, heard.flatMap(({ refused = [] }) => refused).length]).toEqual([true, 2]);
    await eve((say) => say({ hello: { speaks: [1e9, 1e9, 1e9], version: { 1: 1e15, 77: 3 } } }));
  });

  test('says hello again and again', async () => {
    const { heard } = await eve((say) => { for (let i = 0; i < 1000; i++) say({ hello: { speaks: speaks({}), version: {}, all: true } }); });
    expect(heard.filter(({ welcome }) => welcome)).toHaveLength(1);
  });

  test('asks for everything at once', async () => {
    const server = new Server();
    await during((await during(server.open())).shorten()); // or there is nothing that takes a while
    const { heard, isOpen } = await eve((say) => { for (let id = 0; id < 1000; id++) say({ ask: { id } }); }, server);
    expect([heard.filter(({ answer }) => answer), isOpen]).toEqual([[], false]);
  });

  test('shows a selection of ten megabytes, and one that is none', async () => {
    const { ann } = await eve((say) => say({ sign: { client: 3000, time: 1, at: 'x'.repeat(1e7) } }));
    expect(ann.personOf(3000)).toBeUndefined();
    await eve((say) => { for (const sign of [7, {}, { client: -1, time: 1 }, { client: 3000, time: NaN }, { client: 3000, time: 1, at: { path: ['body'] } }]) say({ sign }); });
  });

  test('brings in more than there is room for, a bit at a time', async () => {
    const limits = { inAll: 100_000 }, server = new Server({ limits });
    const { heard } = await eve(async (say, _, epoch) => {
      for (const change of changesOf(epoch, 3000, 60)) { say({}, { changes: [encodeChanges([change])] }); await wait(10); }
    }, server);
    expect(heard.flatMap(({ refused = [] }) => refused)[0]![2]).toBe('It is more than one person may bring in');
    const { length } = server.room!.document.list;
    expect(length > 30 && length < 60).toBe(true);
    // Neither does it help to come back, nor to open the room again.
    server.kill();
    server.start();
    const again = await eve((say, _, epoch) => say({}, { changes: [encodeChanges(changesOf(epoch, 3001))] }), server);
    expect(again.didNothing).toBe(true);
  });

  test('has a file that is too big', async () => {
    const server = new Server({ limits: { inAll: 1e6 } });
    const { didNothing } = await eve((say, _, epoch) => {
      const editor = new Editor(START as Page & { media?: Uint8Array }, { epoch, client: 3000 });
      editor.apply({ path: ['media'], set: new Uint8Array(2e6) });
      say({}, { changes: [encodeChanges(editor.changes())] });
    }, server);
    expect(didNothing).toBe(true);
  });

  test('is there a hundred times', async () => {
    const { server } = await here(), ends: boolean[] = [];
    for (let i = 0; i < 100; i++) {
      const [near, far] = pair();
      near.onclose = () => void ends.push(true);
      server.room!.join(far, { person: 'eve' });
    }
    await wait();
    expect(ends).toHaveLength(50);
  });

  test('has a connection that fails whatever one does with it', async () => {
    const { server, ann, bob } = await here(), fail = (): never => { throw new Error('No'); };
    const broken = { send: fail, close: fail, onmessage: undefined, onclose: undefined, get isBusy(): boolean { return fail(); } } as Connection;
    server.room!.join(broken, { person: 'eve' });
    broken.onmessage!(pack({ hello: { speaks: speaks({}), version: {} } }));
    write(ann, 0, 'Oh ');
    await wait(1000);
    expect([textOf(bob.editor), server.room!.guests]).toEqual(['Oh Hello world', ['ann', 'bob']]);
  });
});

describe('a server', () => {
  // Says something to Ann while she writes. When it has come to its senses, all that she wrote is there, once.
  async function wrong(says: (client: number, message: Uint8Array) => readonly Uint8Array[]) {
    const { there, ann, bob, server } = await here();
    write(ann, 0, 'One ');
    await wait();
    const { client } = ann.editor!;
    there.onTheWay = (message) => says(client, message);
    write(ann, 4, 'two ');
    write(bob, 15, '!');
    await wait(3000);
    write(ann, 8, 'three ');
    await wait(3000);
    const before = { text: textOf(ann.editor), unsaved: ann.state.unsaved };
    there.onTheWay = undefined;
    there.cut();
    there.isOffline = false;
    ann.retry();
    await wait(60_000);
    return { there, ann, bob, server, before, texts: [textOf(ann.editor), textOf(bob.editor), textOf(server.room)] };
  }
  const say = (head: unknown, blobs?: Blobs): Uint8Array[] => [pack(head as object, blobs)];
  const ALL = Array(3).fill('One two three Hello world!');

  test('sends what is no message, or half of one', async () => {
    expect((await wrong(() => [new Uint8Array([1, 2, 3])])).texts).toEqual(ALL);
    expect((await wrong((_, message) => [message.subarray(0, message.length / 2)])).texts).toEqual(ALL);
  });

  test('says words that mean nothing', async () => {
    const heads: object[] = [
      { welcome: 7 }, { welcome: { speaks: speaks({}), epoch: 'x', person: 'ann', mayWrite: true } }, { stored: { 1: 2 } }, { people: ['ann'] },
      { people: [['bob', 'x']] }, { refused: 'x' }, { wait: -1 }, { signs: 3 }, { answer: { id: 1 } }, { differs: [1, 2] }, { constructor: 1 },
    ];
    for (const head of heads) expect((await wrong(() => say(head))).texts, JSON.stringify(head)).toEqual(ALL);
  });

  test('says that everything is stored that will ever be written', async () => {
    const { before, texts } = await wrong((client) => say({ stored: [[client, 1e9]] }));
    expect([before.text, texts]).toEqual(['One two three Hello world', ALL]);
  });

  test('has changes that Ann is said to have made', async () => {
    const { texts, there } = await wrong((client) => say({}, { changes: [encodeChanges([{ client, seq: 2, after: {}, ops: [] , typed: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' }])] }));
    expect([texts, there.lost]).toEqual([ALL, []]);
  });

  test('has changes that do not fit', async () => {
    const { texts, there } = await wrong(() => say({ people: [['eve', 3000]] }, { changes: [encodeChanges([{ client: 3000, seq: 7, after: { 88: 5 }, ops: [] }])] }));
    expect([texts, there.lost]).toEqual([ALL, []]);
  });

  test('begins with another document, or with none', async () => {
    const welcome = { speaks: speaks({}), epoch: 5, person: 'ann', mayWrite: true };
    expect((await wrong(() => say({ welcome }))).texts).toEqual(ALL);
    expect((await wrong(() => say({ welcome }, { base: [NO_DOCUMENT] }))).texts).toEqual(ALL);
  });

  test('wants everybody to wait for a year', async () => {
    const { there, ann, server } = await here();
    there.onTheWay = (message) => [message, pack({ wait: 3e10 })];
    write(ann, 0, 'One ');
    await wait(100);
    there.onTheWay = undefined;
    write(ann, 4, 'two ');
    await wait(61_000);
    expect(textOf(server.room)).toBe('One two Hello world');
  });

  test('takes nothing of what Ann writes: she is told, and it stays where it was until that is done', async () => {
    const { there, ann, bob } = await here();
    let done = (): void => {};
    const lost: string[] = [];
    await during(ann.close());
    const { link } = await during(there.page({ lost: ({ body }, reason) => {
      lost.push(`${textOf({ document: { body, list: [] } })}: ${reason}`);
      return new Promise((resolve) => { done = resolve; });
    } }));
    await wait();
    there.onTheWay = () => say({ refused: [[1, 1, 'No']] });
    write(link, 0, 'One ');
    await wait();
    there.onTheWay = undefined;
    const heads = (): string[] => [...there.disk.files.keys()].filter((name) => name.endsWith('head')).sort();
    await wait(5000);
    expect([textOf(link.editor), lost, heads()]).toEqual([textOf(bob.editor), ['One Hello world: No'], ['1.head', '2.head']]);
    done();
    await wait();
    expect(heads()).toEqual(['2.head']);
    write(link, 0, 'Two ');
    await wait();
    expect([textOf(bob.editor).startsWith('Two '), link.state.isKept]).toEqual([true, true]);
  });

  test('has got its document from a copy of last week', async () => {
    const { server, there, ann, bob } = await here(), copy = new Map(server.disk.files);
    write(bob, 11, '!');
    await wait();
    there.cut();
    write(ann, 0, 'One ');
    server.kill();
    server.disk.files.clear();
    for (const [name, bytes] of copy) server.disk.files.set(name, bytes);
    server.start();
    there.isOffline = false;
    await wait(60_000);
    expect(new Set([ann.editor, bob.editor, server.room].map(textOf))).toEqual(new Set(['One Hello world!'])); // Bob is still there, and has his
    expect(there.lost).toEqual([]);
  });

  test('is of no use for what this browser cannot read: that stays', async () => {
    const { server, there, ann } = await here();
    there.cut();
    write(ann, 0, 'One ');
    await during(ann.close());
    const name = [...there.disk.files.keys()].find((name) => name.includes('base'))!, base = there.disk.files.get(name)!;
    there.disk.files.set(name, NO_DOCUMENT);
    there.isOffline = false;
    const { link } = await during(there.page());
    await wait(1000);
    expect(textOf(link.editor)).toBe('Hello world');
    there.disk.files.set(name, base);
    await during(there.page());
    await wait(1000);
    expect([textOf(server.room), there.lost]).toEqual(['One Hello world', []]);
  });
});
