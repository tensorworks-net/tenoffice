// A world for tests: a server that can be killed, a network that can be cut, pages that disappear in the middle of a word.
import { Editor } from '../core/edit/editor.ts';
import { Replica } from '../core/edit/replica.ts';
import { caret, type TextSelection } from '../core/text/edit/selection.ts';
import { plainText, richText, type RichText } from '../core/text/text.ts';
import { pair, type Connection } from './connection.ts';
import type { Documents } from './documents.ts';
import { Link, type LinkOptions } from './link.ts';
import { Room, type RoomOptions } from './room.ts';
import { joined, type Storage } from './storage.ts';

export interface Page { readonly body: RichText; readonly list: readonly string[] }
export const START: Page = { body: richText('Hello world'), list: ['a', 'b'] };

// With this, whatever is more than a word or two is as much as 300 pages: several changes.
export const inSmallPieces = <S>(piece: number): Documents<Page, S> => ({
  edit: (document, options) => new Editor<Page, S>(document, { ...options, shared: (document, options) => new Replica(document, { ...options, piece }) }),
});

// A storage that outlives those who use it. When they are killed, what was about to be written may be there or not, or half.
export class Disk {
  readonly files = new Map<string, Uint8Array>();
  isFull = false;
  #users = 0;
  readonly #claimed = new Map<string, number>();
  readonly #random: () => number;

  constructor(random: () => number = Math.random) {
    this.#random = random;
  }

  open(): { readonly storage: Storage; readonly kill: () => void } {
    const user = ++this.#users, waiting = new Set<() => void>();
    let isDead = false;
    // `act` with 1 does all of it, with less a part.
    const slowly = <T>(act: (part: number) => T): Promise<T> => new Promise((resolve, reject) => {
      if (isDead) return; // nobody is there to be told
      const halfway = (): void => void (this.#random() < 0.6 && act(this.#random()));
      waiting.add(halfway);
      setTimeout(() => {
        if (isDead) return;
        waiting.delete(halfway);
        if (this.isFull) reject(new Error('There is no room'));
        else resolve(act(1));
      }, 2 * this.#random());
    });
    const { files } = this;
    const storage: Storage = {
      read: (name) => slowly(() => files.get(name)),
      write: (name, bytes) => slowly((part) => void (part > 0.5 && files.set(name, bytes))),
      append: (name, bytes) => slowly((part) => {
        files.set(name, joined([files.get(name) ?? new Uint8Array(), bytes.subarray(0, Math.ceil(bytes.length * part))]));
      }),
      remove: (name) => slowly((part) => void (part > 0.5 && files.delete(name))),
      names: () => slowly(() => [...files.keys()]),
      claim: async (name) => {
        if (isDead || this.#claimed.has(name)) return undefined;
        this.#claimed.set(name, user);
        return () => void (this.#claimed.get(name) === user && this.#claimed.delete(name));
      },
    };
    const kill = (): void => {
      if (isDead) return;
      isDead = true;
      for (const halfway of waiting) halfway();
      for (const [name, by] of this.#claimed) if (by === user) this.#claimed.delete(name);
    };
    return { storage, kill };
  }
}

// A server with one document, whose room is opened again by whoever comes first.
export class Server {
  readonly disk: Disk;
  room: Room<Page> | undefined;
  readonly refused: string[] = [];
  #isUp = true;
  #opening: Promise<Room<Page>> | undefined;
  #kill = (): void => {};
  readonly #options: Partial<RoomOptions<Page>>;

  constructor(options: Partial<RoomOptions<Page>> = {}, disk = new Disk()) {
    this.#options = options;
    this.disk = disk;
  }

  open(): Promise<Room<Page>> {
    return (this.#opening ??= (async () => {
      const { storage, kill } = this.disk.open();
      this.#kill = kill;
      const room = await Room.open<Page>({
        storage, original: () => START, every: 5,
        refused: (_, refused) => void this.refused.push(...refused.map(({ reason }) => reason)), ...this.#options,
      });
      void room.closed.then(() => { if (this.room === room) this.#opening = this.room = undefined; });
      return (this.room = room);
    })());
  }

  async connect(person: string, delay = 1): Promise<Connection> {
    if (!this.#isUp) throw new Error('Nobody answers');
    const room = await this.open(), [near, far] = pair(delay);
    if (!this.#isUp) throw new Error('Nobody answers');
    room.join(far, { person });
    return near;
  }

  // Without a warning, and what it was doing stays undone.
  kill(): void {
    this.#isUp = false;
    this.#kill();
    const { room } = this;
    this.#opening = this.room = undefined;
    void room?.close();
  }

  start(): void {
    this.#isUp = true;
  }
}

// A browser of somebody, in which they open the document in one page or several.
export class Browser {
  readonly disk = new Disk();
  isOffline = false;
  readonly lost: string[] = [];
  // Somebody on the way who may say other things to the page than the room does, or more.
  onTheWay: ((message: Uint8Array) => readonly Uint8Array[]) | undefined;
  readonly #connections = new Set<Connection>();
  readonly #server: Server;
  readonly #person: string;

  constructor(server: Server, person: string) {
    this.#server = server;
    this.#person = person;
  }

  async page(
    options: Partial<LinkOptions<Page, TextSelection>> = {},
  ): Promise<{ readonly link: Link<Page, TextSelection>; readonly kill: () => void }> {
    const { storage, kill } = this.disk.open(), own = new Set<Connection>();
    let isGone = false;
    const link = await Link.open<Page, TextSelection>({
      storage, every: 5, lost: ({ body }) => void this.lost.push(plainText(body)), ...options,
      connect: async () => {
        if (this.isOffline || isGone) throw new Error('There is no network');
        const connection = this.#listen(await this.#server.connect(this.#person));
        if (this.isOffline || isGone) { connection.close(); throw new Error('There is no network'); }
        this.#connections.add(connection);
        own.add(connection);
        return connection;
      },
    });
    return { link, kill: () => {
      isGone = true;
      kill();
      for (const connection of own) connection.close();
      void link.close();
    } };
  }

  #listen(room: Connection): Connection {
    const page: Connection = { send: (message) => room.send(message), close: () => room.close(), onmessage: undefined, onclose: undefined };
    room.onmessage = (message) => { for (const one of this.onTheWay?.(message) ?? [message]) page.onmessage?.(one); };
    room.onclose = () => page.onclose?.();
    return page;
  }

  cut(): void {
    this.isOffline = true;
    for (const connection of this.#connections) connection.close();
    this.#connections.clear();
  }
}

// Lets the time go by until something is done, for without that nothing goes on.
export async function doneWhile<T>(promise: Promise<T>, goOn: () => Promise<unknown>): Promise<T> {
  let done = false;
  void promise.finally(() => { done = true; }).catch(() => {});
  while (!done) await goOn();
  return promise;
}

export function write(link: Link<Page, TextSelection>, offset: number, insert: string): void {
  const delta = [...(offset ? [{ retain: offset }] : []), { insert }];
  link.editor!.apply({ path: ['body'], delta }, { selection: caret(['body'], offset + insert.length), join: 'typing' });
}
export const textOf = (from: { readonly document: Page } | undefined): string => plainText(from!.document.body);
