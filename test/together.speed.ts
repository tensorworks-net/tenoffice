// What it costs when many people write in one long document at the same time, with the server and the connections of
// examples/together:
//
//   ./dev node test/together.speed.ts [people] [chapters] [seconds]          50, 200 (which are 300 pages) and 30
//
// The server is a process, every ten of those who write are another, and so is somebody who reads along and has the pages
// drawn. The time is that of the processor, for the machine has other things to do as well. If it has too much to do, less is
// written than was asked for.
import { fork } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from '../examples/together/connect.ts';
import { filesIn } from '../examples/together/files.ts';
import { Seats } from '../examples/together/seats.ts';
import { Link, memoryStorage, Room, type Connection } from '../src/collab/index.ts';
import { painters } from '../src/core/drawing/paint/testing.ts';
import type { Presence } from '../src/core/edit/index.ts';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import { textLength } from '../src/core/text/text.ts';
import { read, write, type WordDocument } from '../src/word/index.ts';
import { editDocument, select, typeText, type TextSelection } from '../src/word/edit/index.ts';
import { selectedRects } from '../src/word/input/index.ts';
import { caret, layoutDocument, paintPage } from '../src/word/layout/index.ts';
import { book } from './book.ts';

const LETTERS = 5;                         // a second, for each
const GROUP = 10;                          // people in a process
const [role = '50', a = '200', b = '30', c = '', d = ''] = process.argv.slice(2);
const pause = (milliseconds: number): Promise<void> => new Promise((done) => { setTimeout(done, milliseconds); });
type Figures = Readonly<Record<string, number>>;

// What goes over a connection, counted.
function counted(connection: Connection, count: { up: number; down: number }): Connection {
  const { send } = connection;
  let listener: Connection['onmessage'];
  connection.send = (message) => { count.up += message.length + 4; send(message); };
  Object.defineProperty(connection, 'onmessage', {
    get: () => (message: Uint8Array) => { count.down += message.length + 4; listener?.(message); },
    set: (run: Connection['onmessage']) => { listener = run; },
  });
  return connection;
}

const opened = new Map<number, Promise<WordDocument>>(); // all who are in one process have the same, which nobody changes
const open = (bytes: Uint8Array): Promise<WordDocument> => {
  const document = opened.get(bytes.length) ?? read(bytes);
  opened.set(bytes.length, document);
  return document;
};
const linkTo = (url: string, person: string, count: { up: number; down: number }): Promise<Link<WordDocument, TextSelection>> =>
  Link.open<WordDocument, TextSelection>({
    storage: memoryStorage(), open, edit: editDocument, who: { name: person, color: '#c2185b' },
    connect: async () => counted(await connect(`${url}/?person=${person}`), count),
  });

// Says how much of the processor it took from one word of the parent to the next.
function spent(): () => number {
  const start = process.cpuUsage();
  return () => {
    const { user, system } = process.cpuUsage(start);
    return (user + system) / 1000;
  };
}
const told = (): Promise<void> => new Promise((done) => { process.once('message', () => done()); });
const tell = (figures: Figures): void => void process.send!(figures);

const ROLES: Readonly<Record<string, () => Promise<void>>> = {
  async server() {
    const files = filesIn(c), seats = new Seats(), room = await Room.open<WordDocument>({
      storage: files, original: async () => write(book(Number(a))), open: read, save: write, edit: editDocument,
    });
    const server = createServer((request, response) => {
      const { pathname, searchParams } = new URL(request.url!, 'http://here');
      if (request.method === 'GET') room.join(seats.open(response), { person: searchParams.get('person')! });
      else void seats.take(pathname.split('/').at(-1)!, request).then((isTaken) => response.writeHead(isTaken ? 204 : 410).end());
    }).listen(0, '127.0.0.1', () => tell({ port: (server.address() as AddressInfo).port }));
    const log = async (): Promise<number> => (await files.read((await files.names()).find((name) => name.startsWith('log'))!))!.length;
    await told();
    const time = spent(), stored = await log();
    await told();
    tell({ time: time(), stored: await log() - stored });
  },

  // Some of those who write.
  async crowd() {
    const from = Number(b), people = Number(d), count = { up: 0, down: 0 };
    const links = await Promise.all(Array.from({ length: Number(c) - from }, (_, i) => linkTo(a, `person-${from + i}`, count)));
    while (!links.every(({ state }) => state.isOnline)) await pause(50);
    // How long it takes until the second one has what the first one writes.
    const [first, second] = [links[0]!.editor!, links[1]!.editor!], begun: number[] = [], delays: number[] = [];
    second.on(() => { for (const now = performance.now(); delays.length < (second.version[first.client] ?? 0);) delays.push(now - begun[delays.length]!); });
    let isOver = false, letters = 0;
    links.forEach(({ editor }, i) => {
      editor!.selection = select(['body'], Math.floor(((from + i + 0.5) / people) * textLength(editor!.document.body)));
    });
    const writing = links.map(async ({ editor }, i) => {
      await pause((1000 / LETTERS) * Math.random());
      for (let next = performance.now(); !isOver; await pause(Math.max(0, (next += (1000 / LETTERS) * (0.5 + Math.random())) - performance.now()))) {
        const { ops, selection } = typeText(editor!.document, editor!.selection!, 'etaoin shrdlu '[letters++ % 14]!);
        if (!i) begun.push(performance.now());
        editor!.apply(ops, { selection, join: 'typing' });
      }
    });
    tell({});
    await told();
    const time = spent(), before = { ...count, letters };
    delays.length = begun.length;
    await told();
    const sorted = delays.filter((delay) => delay >= 0).toSorted((x, y) => x - y), half = sorted[sorted.length >> 1]!, most = sorted[Math.floor(sorted.length * 0.95)]!;
    tell({ time: time(), letters: letters - before.letters, up: count.up - before.up, down: count.down - before.down, half, most });
    isOver = true;
    await Promise.all(writing);
  },

  // With the pages that are to be seen, in the middle of the document, laid out and painted for all that comes.
  async reader() {
    const count = { up: 0, down: 0 }, link = await linkTo(a, 'reader', count);
    while (!link.state.isOnline) await pause(50);
    const editor = link.editor!, layout = { now: layoutDocument(editor.document, { fonts: fixedFonts(), ...painters }).finish() }, middle = layout.now.pages.length >> 1;
    let times = 0, drawing = 0, isAsked = false;
    const draw = ({ others }: Pick<Presence<TextSelection>, 'others'>): void => {
      isAsked = false;
      const start = process.cpuUsage();
      layout.now = layout.now.update(editor.document);
      const page = layout.now.pageAt(middle)!;
      paintPage(layout.now.context, page);
      for (const { selection } of others) if (selection) { selectedRects(layout.now, selection, [page]); caret(layout.now, selection.focus); }
      const { user, system } = process.cpuUsage(start);
      drawing += (user + system) / 1000;
      times++;
    };
    editor.on(() => { if (!isAsked) { isAsked = true; setTimeout(() => draw(link.state.presence!)); } });
    tell({ pages: layout.now.pages.length });
    await told();
    const time = spent();
    times = drawing = 0;
    await told();
    tell({ time: time(), drawing, times });
  },
};

const start = async (name: string, ...rest: string[]) => {
  const child = fork(import.meta.filename, [name, ...rest]);
  const next = (): Promise<Figures> => new Promise((done, fail) => {
    child.once('message', (figures) => done(figures as Figures));
    child.once('exit', () => fail(new Error(`${name} has ended`)));
  });
  return { child, next, said: await next(), ask: () => { child.send({}); } };
};

if (Object.hasOwn(ROLES, role)) await ROLES[role]!();
else {
  const people = Number(role), seconds = Number(b), directory = await mkdtemp(join(tmpdir(), 'together-'));
  const server = await start('server', a, '', directory), url = `http://127.0.0.1:${server.said['port']}`;
  const groups = Array.from({ length: Math.ceil(people / GROUP) }, (_, i) => start('crowd', url, `${i * GROUP}`, `${Math.min(people, (i + 1) * GROUP)}`, `${people}`));
  const reader = await start('reader', url), all = [server, reader, ...await Promise.all(groups)];
  await pause(5000);
  for (const { ask } of all) ask();
  await pause(seconds * 1000);
  const figures = all.map(({ next }) => next());
  for (const { ask } of all) ask();
  const [s, r, ...crowds] = await Promise.all(figures) as [Figures, Figures, ...Figures[]], time = seconds;
  const sum = (key: string): number => crowds.reduce((sum, one) => sum + one[key]!, 0), letters = sum('letters');
  for (const { child } of all) child.kill('SIGKILL');
  await rm(directory, { recursive: true, force: true });
  const show = (what: string, value: number, unit: string): void => console.log(`${what.padEnd(64)} ${value.toFixed(value < 10 ? 2 : 0).padStart(8)} ${unit}`);
  show('people', people, '');
  show('pages', reader.said['pages']!, '');
  show('letters a second, all together', letters / time, '');
  show('the server: for a letter', (s['time']! / letters) * 1000, 'µs');
  show('the server: of a processor', (s['time']! / time) / 10, '%');
  show('the server stores for a letter', s['stored']! / letters, 'bytes');
  show('a browser, for a letter of anybody', (sum('time') / people / letters) * 1000, 'µs');
  show('a browser: of a processor', (sum('time') / people / time) / 10, '%');
  show('a browser that also shows a page in the middle: of a processor', (r['time']! / time) / 10, '%');
  show('   of that for one drawing', r['drawing']! / r['times']!, 'ms');
  show('   drawings a second', r['times']! / time, '');
  show('sent by one person', sum('up') / people / time, 'bytes/s');
  show('sent to one person', sum('down') / people / time, 'bytes/s');
  show('until somebody else has a letter: half of them', sum('half') / crowds.length, 'ms');
  show('until somebody else has a letter: 95 of 100', sum('most') / crowds.length, 'ms');
}
