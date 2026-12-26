// What it costs when many people write in one long document at the same time, with the server and the connections of
// examples/together:
//
//   ./dev node test/together.speed.ts [people] [chapters] [seconds]          50, 200 (which are 300 pages) and 30
//
// The server is a process, every ten of those who write are another, and so are somebody who reads along and has a page
// drawn, and two between whom it is measured how long a letter is on its way. The time is that of the processor, for the machine
// has other things to do as well. If it has too much to do, less is written than was asked for.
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
import { unpack } from '../src/collab/message.ts';
import { painters } from '../src/core/drawing/paint/testing.ts';
import { decodeChanges } from '../src/core/edit/binary/index.ts';
import type { Presence } from '../src/core/edit/index.ts';
import { countOf } from '../src/core/edit/typing.ts';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import { textLength } from '../src/core/text/text.ts';
import type { WordDocument } from '../src/word/index.ts';
import { editDocument, select, typeText, type TextSelection } from '../src/word/edit/index.ts';
import { placeOf, selectedRects } from '../src/word/input/index.ts';
import { layoutDocument, paintPage, type LaidPage } from '../src/word/layout/index.ts';
import { book } from './book.ts';

const LETTERS = 5;                         // a second, for each
const GROUP = 10;                          // people in a process
const [role = '50', a = '200', b = '30', c = '', d = ''] = process.argv.slice(2);
const pause = (milliseconds: number): Promise<void> => new Promise((done) => { setTimeout(done, milliseconds); });
type Figures = Readonly<Record<string, number>>;

// Who hears of everything that goes over a connection.
interface Ears { up(message: Uint8Array): void; down(message: Uint8Array): void }
function heardBy(connection: Connection, { up, down }: Ears): Connection {
  const { send } = connection;
  let listener: Connection['onmessage'];
  connection.send = (message) => { up(message); send(message); };
  Object.defineProperty(connection, 'onmessage', {
    get: () => (message: Uint8Array) => { down(message); listener?.(message); },
    set: (run: Connection['onmessage']) => { listener = run; },
  });
  return connection;
}

const linkTo = (url: string, person: string, ears: Ears): Promise<Link<WordDocument, TextSelection>> =>
  Link.open<WordDocument, TextSelection>({
    storage: memoryStorage(), edit: editDocument, who: { name: person, color: '#c2185b' },
    connect: async () => heardBy(await connect(`${url}/?person=${person}`), ears),
  });

// Letters at uneven times, until it is over. Somewhere in the document, as far down as `at` says, of 1.
async function write({ editor }: Link<WordDocument, TextSelection>, at: number, isOver: () => boolean, typed: () => void): Promise<void> {
  editor!.selection = select(['body'], Math.floor(at * textLength(editor!.document.body)));
  await pause((1000 / LETTERS) * Math.random());
  for (let next = performance.now(), i = 0; !isOver(); await pause(Math.max(0, (next += (1000 / LETTERS) * (0.5 + Math.random())) - performance.now()))) {
    const { ops, selection } = typeText(editor!.document, editor!.selection!, 'etaoin shrdlu '[i++ % 14]!);
    typed();
    editor!.apply(ops, { selection, join: 'typing' });
  }
}
const isOnline = async (...links: readonly Link<WordDocument, TextSelection>[]): Promise<void> => { while (!links.every(({ state }) => state.isOnline)) await pause(50); };

// The one in the middle, and that which 95 of 100 are below.
function spread(name: string, all: readonly number[]): Figures {
  const sorted = all.toSorted((x, y) => x - y);
  return { [`${name}: half`]: sorted[sorted.length >> 1]!, [`${name}: most`]: sorted[Math.floor(sorted.length * 0.95)]! };
}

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
    const files = filesIn(c), storing: number[] = [], seats = new Seats(), room = await Room.open<WordDocument>({
      storage: { ...files, append: async (name, bytes) => {
        const start = performance.now();
        await files.append(name, bytes);
        storing.push(performance.now() - start);
      } },
      original: () => book(Number(a)), edit: editDocument,
    });
    const server = createServer((request, response) => {
      const { pathname, searchParams } = new URL(request.url!, 'http://here');
      if (request.method === 'GET') room.join(seats.open(response), { person: searchParams.get('person')! });
      else void seats.take(pathname.split('/').at(-1)!, request).then((isTaken) => response.writeHead(isTaken ? 204 : 410).end());
    }).listen(0, '127.0.0.1', () => tell({ port: (server.address() as AddressInfo).port }));
    const log = async (): Promise<number> => (await files.read((await files.names()).find((name) => name.startsWith('log'))!))!.length;
    await told();
    const time = spent(), stored = await log();
    storing.length = 0;
    await told();
    tell({ time: time(), stored: await log() - stored, ...spread('storing', storing) });
  },

  // Some of those who write.
  async crowd() {
    const from = Number(b), people = Number(d), count = { up: 0, down: 0 };
    const ears: Ears = { up: ({ length }) => { count.up += length + 4; }, down: ({ length }) => { count.down += length + 4; } };
    const links = await Promise.all(Array.from({ length: Number(c) - from }, (_, i) => linkTo(a, `person-${from + i}`, ears)));
    await isOnline(...links);
    let isOver = false, letters = 0;
    const writing = links.map((link, i) => write(link, (from + i + 0.5) / people, () => isOver, () => { letters++; }));
    tell({});
    await told();
    const time = spent(), before = { ...count, letters };
    await told();
    tell({ time: time(), letters: letters - before.letters, up: count.up - before.up, down: count.down - before.down });
    isOver = true;
    await Promise.all(writing);
  },

  // One of those who write, and somebody who has what they write. When each letter was where.
  async pair() {
    const typed: number[] = [], sent: number[] = [], came: number[] = [], there: number[] = [], nothing = (): void => {};
    let client = 0, isOver = false;
    const upTo = (times: number[], count: number): void => { for (const now = performance.now(); times.length < count;) times.push(now); };
    const within = (times: number[]) => (message: Uint8Array): void => {
      for (const change of unpack(message).parts('changes').flatMap(decodeChanges)) if (change.client === client) upTo(times, change.seq + countOf(change) - 1);
    };
    const [one, other] = await Promise.all([linkTo(a, 'one', { up: within(sent), down: nothing }), linkTo(a, 'other', { up: nothing, down: within(came) })]);
    await isOnline(one, other);
    client = one.editor!.client;
    other.editor!.on(() => upTo(there, other.editor!.version[client] ?? 0));
    const writing = write(one, 0.3, () => isOver, () => { typed.push(performance.now()); });
    tell({});
    await told();
    const first = typed.length;
    await told();
    const parts = there.map((_, i) => [there[i]! - typed[i]!, sent[i]! - typed[i]!, came[i]! - sent[i]!, there[i]! - came[i]!] as const).slice(first);
    tell({ ...spread('all', parts.map(([all]) => all)), ...spread('waiting', parts.map(([, part]) => part)), ...spread('away', parts.map(([, , part]) => part)), ...spread('taking', parts.map(([, , , part]) => part)) });
    isOver = true;
    await writing;
  },

  // With a page in the middle of the document in sight, which is laid out and painted for all that comes, with the carets on it.
  async reader() {
    const link = await linkTo(a, 'reader', { up: () => {}, down: () => {} });
    await isOnline(link);
    const editor = link.editor!, layout = { now: layoutDocument(editor.document, { fonts: fixedFonts(), ...painters }).finish() }, middle = layout.now.pages.length >> 1;
    let times = 0, drawing = 0, isAsked = false, painted: LaidPage | undefined;
    const draw = ({ others }: Pick<Presence<TextSelection>, 'others'>): void => {
      isAsked = false;
      const start = process.cpuUsage();
      layout.now = layout.now.update(editor.document);
      const page = layout.now.pageAt(middle)!;
      if (page !== painted) paintPage(layout.now.context, (painted = page));
      for (const { selection } of others) if (selection) { selectedRects(layout.now, selection, [page]); placeOf(layout.now, selection, [page]); }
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
  const reader = await start('reader', url), pair = await start('pair', url), all = [server, reader, pair, ...await Promise.all(groups)];
  await pause(5000);
  for (const { ask } of all) ask();
  await pause(seconds * 1000);
  const figures = all.map(({ next }) => next());
  for (const { ask } of all) ask();
  const [s, r, p, ...crowds] = await Promise.all(figures) as [Figures, Figures, Figures, ...Figures[]], time = seconds;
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
  const both = (what: string, figures: Figures, name: string): void => {
    show(`${what}: half of them within`, figures[`${name}: half`]!, 'ms');
    show(`${what}: 95 of 100 within`, figures[`${name}: most`]!, 'ms');
  };
  both('until somebody else has a letter', p, 'all');
  both('   of that until it is sent', p, 'waiting');
  both('   on the way and in the room', p, 'away');
  both('   until it is in the document', p, 'taking');
  both('storing once', s, 'storing');
}
