// A room and those who are in it, over a network of memory.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { select } from '../core/text/edit/selection.ts';
import { Browser, doneWhile, Server, START, textOf, write } from './testing.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const wait = (ms = 200) => vi.advanceTimersByTimeAsync(ms);
const during = <T>(promise: Promise<T>): Promise<T> => doneWhile(promise, () => wait(5));
const ANN = { name: 'Ann', color: '#c2185b' }, BOB = { name: 'Bob', color: '#1976d2' };

async function two(server = new Server()) {
  const browsers = [new Browser(server, 'ann'), new Browser(server, 'bob')] as const;
  const [ann, bob] = [await during(browsers[0].page({ who: ANN })), await during(browsers[1].page({ who: BOB }))];
  await wait();
  return { server, browsers, ann: ann.link, bob: bob.link, kill: ann.kill };
}

test('what one writes the other sees, and it is saved', async () => {
  const { server, ann, bob } = await two();
  expect(ann.state).toMatchObject({ isOnline: true, unsaved: 0, isKept: true, mayWrite: true });
  write(ann, 5, ',');
  expect(ann.state.unsaved).toBe(1);
  await wait();
  expect([textOf(bob.editor), textOf(server.room), ann.state.unsaved]).toEqual(['Hello, world', 'Hello, world', 0]);
  write(bob, 0, 'Oh! ');
  write(ann, 12, '!');
  await wait();
  expect([textOf(ann.editor), textOf(bob.editor)]).toEqual(['Oh! Hello, world!', 'Oh! Hello, world!']);
});

test('nobody is told anything before it is stored', async () => {
  const { server, ann, bob } = await two();
  server.disk.isFull = true;
  write(ann, 0, 'x');
  await wait(100);
  expect([textOf(bob.editor), ann.state.unsaved]).toEqual(['Hello world', 1]);
  expect(server.room).toBeUndefined(); // it does not know what is in its storage
  server.disk.isFull = false;
  await wait(3000);
  expect([textOf(bob.editor), ann.state.unsaved]).toEqual(['xHello world', 0]);
});

test('without a network one goes on, for a day, and closes the page', async () => {
  const { browsers: [there], ann, bob } = await two();
  there.cut();
  await wait();
  write(ann, 5, ',');
  write(bob, 0, 'Oh! ');
  await wait(86_400_000 / 24);
  expect(ann.state).toMatchObject({ isOnline: false, unsaved: 1 });
  await during(ann.close());
  const later = (await during(there.page())).link;
  expect(textOf(later.editor)).toBe('Hello, world');
  write(later, 12, '!');
  there.isOffline = false;
  later.retry();
  await wait(1000);
  expect([textOf(later.editor), textOf(bob.editor), later.state.unsaved]).toEqual(['Oh! Hello, world!', 'Oh! Hello, world!', 0]);
});

test('what one did before one closed the page can be undone when one comes back', async () => {
  const { browsers: [there], ann, bob } = await two();
  write(ann, 5, ',');
  await wait();
  await during(ann.close());
  write(bob, 0, 'Oh! ');
  const { link } = await during(there.page());
  await wait();
  expect(textOf(link.editor)).toBe('Oh! Hello, world');
  link.editor!.undo();
  await wait();
  expect([textOf(link.editor), textOf(bob.editor)]).toEqual(['Oh! Hello world', 'Oh! Hello world']);
});

test('a page that is gone in the middle of a word leaves it to the next one', async () => {
  const { browsers: [there], ann, bob, kill } = await two();
  const second = await during(there.page());
  await wait();
  there.cut();
  write(ann, 5, ' dear');
  write(second.link, 0, '2 ');
  await wait(20);
  kill();
  second.kill();
  there.isOffline = false;
  const { link } = await during(there.page()); // one page, where there were two
  await wait(3000);
  expect([textOf(link.editor), textOf(bob.editor)]).toEqual(['2 Hello dear world', '2 Hello dear world']);
  expect([...there.disk.files.keys()].filter((name) => name.endsWith('head'))).toHaveLength(1);
  expect(there.lost).toEqual([]);
});

test('what a page has left is not lost if the one that finds it is closed at that moment', async () => {
  for (let moment = 0; moment < 20; moment++) {
    const { browsers: [there], ann, bob, kill } = await two();
    there.cut();
    write(ann, 5, ' dear');
    await wait(20);
    const { link } = await during(there.page());
    kill();
    there.isOffline = false;
    link.retry();
    await wait(moment);
    await during(link.close());
    await during(there.page());
    await wait(3000);
    expect(textOf(bob.editor), `closed after ${moment} ms`).toBe('Hello dear world');
  }
});

test('two pages of the same person are like two people', async () => {
  const { browsers: [there], ann } = await two(), { link } = await during(there.page({ who: ANN }));
  await wait();
  write(ann, 0, 'a');
  write(link, 11, 'b');
  await wait();
  expect([textOf(ann.editor), textOf(link.editor)]).toEqual(['aHello worldb', 'aHello worldb']);
  expect(link.state.presence!.others.map(({ name }) => name).sort()).toEqual(['Ann', 'Bob']);
});

test('a server that is killed goes on where it was', async () => {
  const { server, ann, bob } = await two();
  write(ann, 0, 'a');
  await wait();
  server.kill();
  write(ann, 1, 'b');
  write(bob, 12, 'c');
  await wait(5000);
  expect([ann.state.isOnline, ann.state.unsaved]).toEqual([false, 1]);
  server.start();
  await wait(30_000);
  expect([textOf(ann.editor), textOf(bob.editor), textOf(server.room)]).toEqual(Array(3).fill('abHello worldc'));
});

test('a history is begun anew, and who was away brings over what they did', async () => {
  const { server, browsers: [there], ann, bob } = await two();
  write(ann, 0, 'a');
  await wait();
  there.cut();
  write(ann, 1, 'nn ');
  ann.editor!.apply({ path: ['list'], at: 1, remove: 1, insert: ['new'] });
  write(bob, 12, '!');
  await wait();
  const before = bob.editor;
  await during(server.room!.shorten());
  await wait(1000);
  expect(bob.editor).not.toBe(before);
  write(bob, 0, 'Oh ');
  await wait();
  there.isOffline = false;
  ann.retry();
  await wait(1000);
  expect(textOf(ann.editor)).toBe('Oh ann Hello world!');
  expect(ann.editor!.document.list).toEqual(['a', 'new']);
  expect([bob.editor!.document, server.room!.document]).toEqual([ann.editor!.document, ann.editor!.document]);
  expect([there.lost, ann.state.unsaved]).toEqual([[], 0]);
});

test('what each could not know of the other is put right by who comes back, also if the history was begun anew', async () => {
  for (const isNew of [false, true]) {
    const { server, browsers: [there], ann, bob } = await two();
    write(bob, 0, 'one\n');
    await wait();
    there.cut();
    ann.editor!.apply({ path: ['body'], delta: [{ delete: 4 }] });
    write(bob, 3, ' and two');
    await wait();
    if (isNew) await during(server.room!.shorten());
    await wait(1000);
    there.isOffline = false;
    ann.retry();
    await wait(1000);
    expect([textOf(ann.editor), textOf(bob.editor), textOf(server.room), ann.state.unsaved]).toEqual([...Array(3).fill(' and two\nHello world'), 0]);
  }
});

test('what one page wrote without a network and the next took back is no riddle to a room that has begun anew', async () => {
  const { server, browsers: [there], ann } = await two();
  there.cut();
  write(ann, 0, 'a');
  await wait(2000);                        // or it is one step
  write(ann, 1, 'b');
  await during(ann.close());
  const { link } = await during(there.page());
  link.editor!.undo();                     // it is another client that does so, of which the room knows nothing, like of the first
  await during(server.room!.shorten());
  there.isOffline = false;
  link.retry();
  await wait(1000);
  expect([there.lost, textOf(server.room), link.state.unsaved]).toEqual([[], 'aHello world', 0]);
});

test('if the old history is gone too, one is told', async () => {
  const { server, browsers: [there], ann } = await two(new Server({ keepFor: -1 }));
  there.cut();
  write(ann, 0, 'mine ');
  await during(server.room!.shorten());
  await wait();
  await during(server.room!.shorten());
  there.isOffline = false;
  ann.retry();
  await wait(1000);
  expect(there.lost).toEqual(['mine Hello world']);
  expect(textOf(ann.editor)).toBe('Hello world');
});

test('a history that has got long is begun anew when everybody has gone', async () => {
  const { server, browsers, ann, bob } = await two(new Server({ longest: 10 }));
  for (let i = 0; i < 12; i++) write(ann, i, 'x');
  await wait();
  await during(ann.close());
  await wait();
  const { size } = server.disk.files;
  await during(bob.close());
  await wait();
  expect(server.disk.files.size).toBe(size + 2);
  const { link } = await during(browsers[0].page());
  await wait();
  expect(textOf(link.editor)).toBe(`${'x'.repeat(12)}Hello world`);
  expect(link.editor!.version).toEqual({ [Object.keys(link.editor!.version)[0]!]: 1 }); // the epoch
});

test('the server edits as well, and may undo what others did', async () => {
  const { server, ann, bob } = await two(), { room } = server;
  room!.editor.apply({ path: ['list', 0], set: 'server' });
  write(ann, 0, 'bad ');
  await wait();
  expect([ann.editor!.document.list, bob.editor!.document.list]).toEqual(Array(2).fill(['server', 'b']));
  expect(ann.personOf(1)).toBe('');
  const own = Number(Object.keys(ann.editor!.version).find((client) => ann.personOf(Number(client)) === 'ann'));
  room!.editor.revert([[own, 1, 1]]);
  await wait();
  expect([textOf(ann.editor), textOf(bob.editor)]).toEqual(['Hello world', 'Hello world']);
  await during(room!.close());
  await wait(3000);
  expect(textOf(server.room)).toBe('Hello world');
});

test('who may undo whose is asked by person', async () => {
  const { server, ann, bob } = await two(new Server({ mayUndo: (who) => who === 'ann' })), { room } = server;
  void room;
  write(bob, 0, 'x');
  await wait();
  // The room allows it, but this page was not told so: both have to be asked the same.
  const own = Number(Object.keys(bob.editor!.version).find((client) => bob.personOf(Number(client)) === 'bob'));
  expect(() => ann.editor!.revert([[own, 1, 1]])).toThrow(TypeError);
});

test('others are seen while they are here', async () => {
  const { ann, bob, browsers } = await two();
  ann.editor!.selection = select(['body'], 0, 5);
  ann.state.presence!.update();
  await wait();
  expect(bob.state.presence!.others).toMatchObject([{ ...ANN, selection: select(['body'], 0, 5) }]);
  browsers[0].cut();
  await wait();
  expect(bob.state.presence!.others).toEqual([]);
  browsers[0].isOffline = false;
  ann.retry();
  await wait();
  expect(bob.state.presence!.others).toMatchObject([ANN]);
  expect(ann.state.presence!.others).toMatchObject([BOB]);
});

test('versions are remembered, and one can be given a name', async () => {
  const { server, ann } = await two();
  write(ann, 0, 'a');
  await wait(700_000);
  write(ann, 1, 'b');
  await wait();
  await during(server.room!.name('Draft'));
  write(ann, 2, 'c');
  await wait();
  const { moments } = server.room!, texts = moments.map(({ version }) => textOf(server.room!.editor.at(version)));
  expect(texts).toEqual(['aHello world', 'abHello world']);
  expect(moments[1]!.name).toBe('Draft');
  server.kill();
  server.start();
  expect((await during(server.open())).moments).toEqual(moments);
});

test('the original is asked for once', async () => {
  let asked = 0;
  const server = new Server({ original: () => { asked++; return START; } });
  await during(server.open());
  server.kill();
  server.start();
  await during(server.open());
  expect(asked).toBe(1);
});
