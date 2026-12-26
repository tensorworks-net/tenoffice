// Several people work in one document, workbook or presentation: a server without any packages.
//
//   node --conditions=source examples/together/server.ts [directory] [--port 3000]
//
// Then http://localhost:3000/plan.docx has two editors side by side, and the same page in another browser two more. So have
// plan.xlsx and plan.pptx, and any other name. Documents are kept in the directory. The server may be killed and started again at
// any time, and nobody loses a letter.
//
// Who somebody is, is what they say here. An application asks its own sessions for that, before `room.join`.
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { Room } from '@tensorworks-net/tenoffice/collab';
import { filesIn } from './files.ts';
import type { Kind } from './kinds.ts';
import { Seats } from './seats.ts';

const { values: { port }, positionals: [directory = 'documents'] } = parseArgs({
  allowPositionals: true, options: { port: { type: 'string', default: '3000' } },
});

// ---- the documents ----

// What is asked of a room here, whatever is in it.
interface Open extends Pick<Room<unknown>, 'join' | 'guests' | 'close' | 'closed'> {
  readonly type: string;
  file(): Promise<Uint8Array>;
}
async function open<D, S>(name: string, kind: Kind<D, S>): Promise<Open> {
  const room = await Room.open<D>({
    ...kind, storage: filesIn(join(directory, name)), original: kind.begin,
    refused: (person, refused) => console.warn(`${name}: refused from ${person}:`, refused.map(({ reason }) => reason)),
  });
  return {
    type: kind.type, closed: room.closed, join: (...guest) => room.join(...guest), get guests() { return room.guests; },
    close: () => room.close(), file: async () => { await room.settle(); return kind.write(room.document); },
  };
}
const KINDS: Readonly<Record<string, (name: string) => Promise<Open>>> = {
  docx: async (name) => open(name, (await import('./word.ts')).word),
  xlsx: async (name) => open(name, (await import('./sheets.ts')).sheets),
  pptx: async (name) => open(name, (await import('./slides.ts')).slides),
};
const rooms = new Map<string, Promise<Open>>();

// The room of a document, which is opened for the first who comes, and again should it have failed.
function roomOf(name: string): Promise<Open> {
  const known = rooms.get(name);
  if (known) return known;
  const opening = KINDS[name.split('.').at(-1)!]!(name);
  rooms.set(name, opening);
  // It is over when it is closed or could not be opened, and that is why, unless nothing was wrong.
  void opening.then((room) => room.closed, (error: unknown) => error).then((reason) => {
    rooms.delete(name);
    if (reason !== undefined) console.error(`${name}:`, reason);
  });
  return opening;
}

// A room in which nobody has been for a minute needs no memory.
const empty = new Set<Open>();
setInterval(() => void (async () => {
  for (const room of await Promise.all([...rooms.values()].map((room) => room.catch(() => undefined)))) {
    if (!room) continue;
    if (room.guests.length) empty.delete(room);
    else if (empty.delete(room)) await room.close();
    else empty.add(room);
  }
})(), 60_000).unref();

// ---- what is asked for ----

const seats = new Seats(), HERE = import.meta.dirname, ROOT = join(HERE, '../..');
type Answer = (request: IncomingMessage, response: ServerResponse, url: URL, ...parts: string[]) => Promise<unknown>;

const PLACES: readonly (readonly [method: string, path: RegExp, answer: Answer])[] = [
  ['GET', /^\/$/, async (_, response) => response.writeHead(302, { location: '/plan.docx' }).end()],
  ['GET', /^\/[\w-]{1,100}\.(?:docx|xlsx|pptx)$/, async (_, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8').end(await readFile(join(HERE, 'page.html')));
  }],
  ['GET', /^\/([\w-]{1,100}\.(?:docx|xlsx|pptx))\/room$/, async (_, response, { searchParams }, name) => {
    const person = searchParams.get('person');
    const room = person ? await roomOf(name!) : undefined;
    if (!person || !room) response.writeHead(400).end();
    else if (!response.destroyed) room.join(seats.open(response), { person });
  }],
  ['POST', /^\/seats\/([\w-]+)$/, async (request, response, _, id) => response.writeHead(await seats.take(id!, request) ? 204 : 410).end()],
  ['GET', /^\/([\w-]{1,100}\.(?:docx|xlsx|pptx))\/file$/, async (_, response, __, name) => {
    const room = await roomOf(name!);
    response.setHeader('content-type', room.type).end(await room.file());
  }],
  // The library and this example for the browser, which only have to lose their types. An application has them bundled.
  ['GET', /^\/((?:src|examples\/together)\/[\w/.-]+\.ts)$/, async (_, response, __, path) => {
    response.setHeader('content-type', 'text/javascript').end(await scriptOf(path!));
  }],
];

const scripts = new Map<string, Promise<string>>();
function scriptOf(path: string): Promise<string> {
  const script = scripts.get(path) ?? readFile(join(ROOT, path), 'utf8').then((source) => stripTypeScriptTypes(source));
  scripts.set(path, script);
  return script;
}

const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://here');
  for (const [method, path, answer] of PLACES) {
    const parts = method === request.method ? path.exec(url.pathname) : null;
    if (parts) return void answer(request, response, url, ...parts.slice(1)).catch((error: unknown) => {
      console.error(error);
      if (response.headersSent) response.destroy();
      else response.writeHead(500).end();
    });
  }
  response.writeHead(404).end();
});
server.listen(Number(port), '127.0.0.1', () => console.log(`http://127.0.0.1:${port}`));

// Asked to end, it stores what is on its way. That is only more polite: it may just as well be killed.
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void (async () => {
  await Promise.allSettled([...rooms.values()].map(async (room) => (await room).close()));
  process.exit();
})());
