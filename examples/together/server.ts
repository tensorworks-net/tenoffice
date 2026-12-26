// Several people write in one Word document: a server without any packages.
//
//   node --conditions=source examples/together/server.ts [directory] [--port 3000]
//
// Then http://localhost:3000 has two editors side by side, and the same page in another browser two more. Documents are kept
// in the directory. The server may be killed and started again at any time, and nobody loses a letter.
//
// Who somebody is, is what they say here. An application asks its own sessions for that, before `room.join`.
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { Room } from '@tensorworks-net/tenoffice/collab';
import { createDocument, paragraph, read, write, type WordDocument } from '@tensorworks-net/tenoffice/word';
import { editDocument } from '@tensorworks-net/tenoffice/word/edit';
import { filesIn } from './files.ts';
import { Seats } from './seats.ts';

const { values: { port }, positionals: [directory = 'documents'] } = parseArgs({
  allowPositionals: true, options: { port: { type: 'string', default: '3000' } },
});

// ---- the documents ----

const NEW = createDocument([
  paragraph('Two people, one page', { style: 'Heading1' }),
  'Write in either of the two: what one does is in the other at once, and stays each one’s own to undo.',
  'Take away the network of one of them, or stop the server, and go on writing. When it is back, both have everything.',
], { properties: { title: 'Two people, one page' } });
const rooms = new Map<string, Promise<Room<WordDocument>>>();

// The room of a document, which is opened for the first who comes, and again should it have failed.
function roomOf(name: string): Promise<Room<WordDocument>> {
  const open = rooms.get(name);
  if (open) return open;
  const opening = Room.open<WordDocument>({
    storage: filesIn(join(directory, name)), original: () => write(NEW), open: read, save: write, edit: editDocument,
    refused: (person, refused) => console.warn(`${name}: refused from ${person}:`, refused.map(({ reason }) => reason)),
  });
  rooms.set(name, opening);
  // It is over when it is closed or could not be opened, and that is why, unless nothing was wrong.
  void opening.then((room) => room.closed, (error: unknown) => error).then((reason) => {
    rooms.delete(name);
    if (reason !== undefined) console.error(`${name}:`, reason);
  });
  return opening;
}

// A room in which nobody has been for a minute needs no memory.
const empty = new Set<Room<WordDocument>>();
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
  ['GET', /^\/$/, async (_, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8').end(await readFile(join(HERE, 'page.html')));
  }],
  ['GET', /^\/documents\/([\w-]{1,100})$/, async (_, response, { searchParams }, name) => {
    const person = searchParams.get('person');
    const room = person ? await roomOf(name!) : undefined;
    if (!person || !room) response.writeHead(400).end();
    else if (!response.destroyed) room.join(seats.open(response), { person });
  }],
  ['POST', /^\/seats\/([\w-]+)$/, async (request, response, _, id) => response.writeHead(await seats.take(id!, request) ? 204 : 410).end()],
  ['GET', /^\/documents\/([\w-]{1,100})\.docx$/, async (_, response, __, name) => {
    const { document } = await roomOf(name!);
    response.setHeader('content-type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document').end(await write(document));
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
