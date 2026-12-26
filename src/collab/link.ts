// The side of whoever edits: gets the document from a room and goes on being connected to it, for days. One can write at any
// time. What is written is kept in this browser first, and sent until the room says that it is stored, whatever happens in
// between: no network, a server that stops, a page that is closed in the middle of a word.
//
//   const link = await Link.open({ storage, connect: () => …a connection…, open: readDocx, edit: editDocument, who });
//   link.subscribe(({ editor, isOnline, unsaved }) => …);     // a store: the editor comes when there is something to edit
//
// Each page that has a document open has a seat of its own in the storage, and a client number that nobody ever has again:
// two pages of the same person are like two people. What was left behind by a page that is gone is sent by the next one.
import { decodeChanges, encodeChanges } from '../core/edit/binary/index.ts';
import type { Change, Version } from '../core/edit/change.ts';
import type { Editor, Session } from '../core/edit/editor.ts';
import { Presence, type Person, type PresenceOptions } from '../core/edit/presence.ts';
import { Pulse } from '../core/edit/pulse.ts';
import { newClient } from '../core/edit/replica.ts';
import { countOf } from '../core/edit/typing.ts';
import { carry, type Past } from './carry.ts';
import type { Connection } from './connection.ts';
import { editorOf, People, type Documents, type Owners } from './documents.ts';
import { Journal } from './journal.ts';
import { pack, unpack, type Blobs, type Message } from './message.ts';
import type { Counts, FormerEpoch, FromRoom, ToRoom } from './room.ts';
import type { Storage } from './storage.ts';

export interface LinkOptions<D, S = unknown> extends Documents<D, S> {
  readonly storage: Storage;               // of this browser, for this document and this person
  readonly connect: () => Connection | Promise<Connection>;
  readonly who?: Person;                   // the name and color for the others. Without it, one is not seen and sees nobody
  readonly presence?: PresenceOptions;
  readonly every?: number;                 // milliseconds between two messages, at least. Default 50
  // What was written here and not sent cannot be brought into the document any more: the history it belongs to is gone, or the
  // room does not take it. This is the document with it, for the person to save. The link goes on with that of the room.
  readonly lost?: (document: D, reason: string) => void;
}

export interface LinkState<D, S = unknown> {
  readonly editor?: Editor<D, S>;          // another one if the history was begun anew: whatever shows the document begins again
  readonly presence?: Presence<S>;
  readonly isOnline: boolean;
  readonly unsaved: number;                // how many changes the room has not said to be stored. 0: "saved"
  // What is unsaved is at least kept in this browser, within milliseconds of being written: `flush` is done when it is. False if
  // the storage there fails.
  readonly isKept: boolean;
  readonly mayWrite: boolean;
}

interface Epoch<D, S> {
  readonly number: number;
  readonly original: D;
  readonly editor: Editor<D, S>;
  readonly people: People;
  readonly stored: Map<number, number>;    // how many changes of each are in the room
  readonly own: readonly number[];         // the client numbers with which something may have been written here
}

const SILENCE = 45_000, ALIVE = 15_000, SLOW = 30_000, MANY_RECORDS = 200, TOO_MANY_RECORDS = 5000, MANY_CHANGES = 1000;

export class Link<D, S = unknown> {
  readonly ready: Promise<Editor<D, S>>;   // the first editor
  readonly #options: LinkOptions<D, S>;
  readonly #seat: Seat;
  readonly #listeners = new Set<(state: LinkState<D, S>) => void>();
  readonly #keeping = new Pulse(0, () => this.#keep());
  readonly #sessions = new Pulse(1000, () => this.#keepSession());
  readonly #sending: Pulse;
  readonly #timer: ReturnType<typeof setInterval>;
  #ready!: (editor: Editor<D, S>) => void;
  #epoch: Epoch<D, S> | undefined;
  #presence: Presence<S> | undefined;
  #journal: Journal | undefined;
  #kept: Version = {};                     // what is in the journal
  #records = 0;                            // in how many pieces
  #later: ReturnType<typeof setTimeout> | undefined; // when what others did is put there as well
  #news: Counts = [];                      // what the room has said since, for the journal
  #me = '';                                // who one is, says the room
  #mayWrite = true;
  #isKept = true;
  #failed = 0;                             // when it was not, the last time
  #connection: Connection | undefined;
  #isOnline = false;
  #isClosed = false;
  #asked: Version = {};                    // what the room was told is here
  #sent: number | undefined;               // when something was that has not been answered yet
  #began = 0;                              // when it was connected
  #heard = 0;                              // when something last came
  #told = 0;                               // and went
  #tries = 0;
  #again: ReturnType<typeof setTimeout> | undefined;
  #turn: Promise<void> = Promise.resolve(); // one message after the other, for opening a document takes a while
  #rescued: Link<D, S> | undefined;        // that sends what another page has left behind

  private constructor(options: LinkOptions<D, S>, seat: Seat) {
    this.#options = options;
    this.#seat = seat;
    this.#sending = new Pulse(options.every ?? 50, () => this.#sendChanges());
    this.ready = new Promise((resolve) => { this.#ready = resolve; });
    this.#timer = setInterval(() => this.#look(), 1000);
  }

  // Begins with what is in the storage, so that one can go on without a network.
  static async open<D, S = unknown>(options: LinkOptions<D, S>): Promise<Link<D, S>> {
    const link = new Link(options, await takeSeat(options.storage));
    await link.#begin();
    return link;
  }

  get state(): LinkState<D, S> {
    const { editor } = this;
    return {
      ...(editor && { editor }), ...(this.#presence && { presence: this.#presence }),
      isOnline: this.#isOnline, unsaved: this.#unsaved(), isKept: this.#isKept, mayWrite: this.#mayWrite,
    };
  }

  get editor(): Editor<D, S> | undefined {
    return this.#epoch?.editor;
  }

  subscribe(run: (state: LinkState<D, S>) => void): () => void {
    this.#listeners.add(run);
    run(this.state);
    return () => void this.#listeners.delete(run);
  }

  // Who has made the changes of a client number.
  personOf(client: number): string | undefined {
    return this.#epoch?.people.of(client);
  }

  // Tries now to reach the room, and does not wait for the next time: when the browser says that there is a network again.
  retry(): void {
    this.#tries = 0;
    if (!this.#connection) void this.#connect();
  }

  // Keeps what there is in this browser. To be called when the page is hidden or closed, though there may be no time to wait
  // for it then.
  async flush(): Promise<void> {
    this.#keeping.ask();
    this.#sessions.ask();
    await Promise.all([this.#keeping.settle(), this.#sessions.settle()]);
    await this.#turn; // the document may just have been begun anew
    this.#keeping.ask();
    await this.#keeping.settle();
  }

  async close(): Promise<void> {
    if (this.#isClosed) return;
    this.#isClosed = true;
    this.#presence?.close();
    clearInterval(this.#timer);
    clearTimeout(this.#again);
    clearTimeout(this.#later);
    this.#sending.stop();
    this.#connection?.close();
    this.#isOnline = false;
    this.#tell();
    await this.#rescued?.close();
    await this.flush();
    this.#keeping.stop();
    this.#sessions.stop();
    this.#seat.release();
  }

  #tell(): void {
    const { state } = this;
    for (const run of [...this.#listeners]) run(state);
  }

  // ---- what is kept here ----

  async #begin(): Promise<void> {
    const { storage } = this.#options, { prefix } = this.#seat;
    try {
      this.#journal = await Journal.open(storage, prefix);
      if (this.#journal) {
        const [{ me, people, changes, stored, records }, base, session] = await Promise.all([
          read(this.#journal), this.#journal.base(), storage.read(`${prefix}session`),
        ]);
        this.#me = me;
        const original = await this.#options.open(base), number = this.#journal.epoch, client = newClient();
        people.add(client, me);
        const editor = editorOf(this.#options, original, {
          epoch: number, client, people, changes, ...(session && { session: unpack(session).head as unknown as Session }),
        });
        this.#use({ number, original, editor, people, stored });
        this.#kept = editor.version;
        this.#records = records;
        if (records > MANY_RECORDS) await this.#keepAll(this.#journal, this.#epoch!);
      }
    } catch {
      this.#isKept = false; // it cannot be read, or not be opened any more. The room has all but what was never sent
    }
    void this.#connect();
  }

  #use(begun: Omit<Epoch<D, S>, 'own'>): void {
    const { editor, stored, number, people } = begun;
    stored.set(number, 1); // which the epoch counts as, in every version
    const before = Object.keys(editor.version).map(Number).filter((client) => client !== editor.client && people.of(client) === this.#me);
    const epoch = this.#epoch = { ...begun, own: [editor.client, ...before] };
    editor.on(({ origin }) => {
      if (this.#epoch !== epoch || origin === 'remote') return;
      this.#keeping.ask();
      this.#sessions.ask();
      this.#sending.ask();
      this.#tell();
    });
    this.#presence?.close();
    const { who, presence } = this.#options;
    this.#presence = who && new Presence<S>(editor, who, (sign) => { if (this.#isOnline) this.#send({ sign }); }, presence);
    this.#ready(editor);
  }

  #head(people: Owners, stored: Counts): JournalHead & Readonly<Record<string, unknown>> {
    return { me: this.#me, ...(people.length && { people }), ...(stored.length && { stored }) };
  }

  // Everything that is new, others' changes as well: so there is something to open where there is no network.
  async #keep(): Promise<void> {
    const epoch = this.#epoch;
    if (!epoch || !this.#journal || this.#journal.epoch !== epoch.number) return;
    const { editor, people } = epoch, { version } = editor, stored = this.#news, wasKept = this.#isKept;
    this.#news = [];
    try {
      if (wasKept && this.#records < TOO_MANY_RECORDS) {
        const changes = editor.changes(this.#kept), isNew = ({ client }: Change): boolean => !Object.hasOwn(this.#kept, client);
        if (!changes.length && !stored.length) return;
        const owners = people.list(new Set(changes.filter(isNew).map(({ client }) => client)));
        await this.#journal.append(this.#head(owners, stored), { changes: changes.length ? [encodeChanges(changes)] : [] });
        this.#records++;
      } else await this.#keepAll(this.#journal, epoch); // for nobody knows what became of it the last time
      this.#kept = version;
      this.#isKept = true;
    } catch {
      this.#news = [...stored, ...this.#news];
      this.#isKept = false;
      this.#failed = performance.now();
    }
    if (this.#isKept !== wasKept) this.#tell();
  }

  // In one record, which is read ten times as fast as thousands.
  async #keepAll(journal: Journal, { people, stored, editor }: Epoch<D, S>): Promise<void> {
    await journal.rewrite(this.#head(people.list(), [...stored]), { changes: [encodeChanges(editor.changes())] });
    this.#records = 1;
  }

  // What came from others is in the room, so there is no hurry. It is kept with what is written here, if that is sooner.
  #keepLater(): void {
    this.#later ??= setTimeout(() => {
      this.#later = undefined;
      this.#keeping.ask();
    }, 1000);
  }

  // What one can undo.
  async #keepSession(): Promise<void> {
    if (this.editor && this.#journal) await this.#options.storage.write(`${this.#seat.prefix}session`, pack(this.editor.session)).catch(() => {});
  }

  // ---- being connected ----

  async #connect(): Promise<void> {
    clearTimeout(this.#again);
    this.#again = undefined;
    if (this.#isClosed || this.#connection) return;
    let connection: Connection;
    try {
      connection = await this.#options.connect();
    } catch {
      return this.#tryAgain();
    }
    if (this.#isClosed || this.#connection) return connection.close();
    this.#connection = connection;
    this.#began = this.#heard = performance.now();
    this.#sent = undefined;
    connection.onclose = () => this.#disconnected(connection);
    connection.onmessage = (message) => {
      this.#heard = performance.now();
      this.#turn = this.#turn.then(async () => {
        if (this.#connection === connection) await this.#receive(message);
      }).catch(() => connection.close()); // it is damaged. Next time comes what is missing
    };
    const epoch = this.#epoch;
    this.#asked = epoch?.editor.version ?? {};
    this.#send({ hello: { ...(epoch && { epoch: epoch.number }), version: this.#asked } });
  }

  #disconnected(connection: Connection): void {
    if (this.#connection !== connection) return;
    this.#connection = undefined;
    this.#isOnline = false;
    if (performance.now() - this.#began > ALIVE) this.#tries = 0; // or it goes well for a moment and then does not, for ever
    this.#tell();
    this.#tryAgain();
  }

  // Longer and longer, up to half a minute, and not all at the same moment if it is the server that was gone.
  #tryAgain(): void {
    if (this.#isClosed || this.#again !== undefined) return;
    const wait = Math.min(30_000, 250 * 2 ** this.#tries++) * (0.5 + Math.random() / 2);
    this.#again = setTimeout(() => void this.#connect(), wait);
  }

  #send(head: ToRoom, blobs: Blobs = {}): void {
    this.#told = performance.now();
    this.#connection?.send(pack(head, blobs));
  }

  // Everything the room does not have, a part at a time: the next goes when that is stored.
  #sendChanges(): void {
    const epoch = this.#epoch;
    if (!epoch || !this.#isOnline || !this.#mayWrite || this.#sent !== undefined || !this.#unsaved()) return;
    const changes = epoch.editor.changes(Object.fromEntries(epoch.stored)).slice(0, MANY_CHANGES);
    if (!changes.length) return;
    this.#sent = performance.now();
    this.#send({}, { changes: [encodeChanges(changes)] });
  }

  #look(): void {
    const now = performance.now(), connection = this.#connection;
    if (!this.#isKept && now - this.#failed > ALIVE) this.#keeping.ask();
    if (!connection) return;
    if (now - this.#heard > SILENCE || (this.#sent !== undefined && now - this.#sent > SLOW && now - this.#heard > SLOW)) connection.close();
    else if (now - this.#told > ALIVE) this.#send({});
  }

  // ---- what the room says ----

  async #receive(message: Uint8Array): Promise<void> {
    const { head, parts } = unpack(message), { welcome, stored = [], people = [], signs = [], refused, wait } = head as FromRoom;
    if (welcome) {
      this.#me = welcome.person;
      this.#mayWrite = welcome.mayWrite;
      if (welcome.epoch !== this.#epoch?.number) await this.#move(welcome.epoch, welcome.former ?? [], parts);
      else for (const [client, count] of Object.entries(this.#asked)) this.#epoch.stored.set(Number(client), count);
      this.#isOnline = true;
      this.#presence?.repeat();
      void this.#rescue();
    }
    const epoch = this.#epoch;
    if (!epoch) return;
    epoch.people.addAll(people);
    for (const [client, count] of stored) {
      if (welcome && epoch.people.of(client) !== this.#me) return this.#lose('The room has lost changes that others have made');
      epoch.stored.set(client, count);
    }
    if (stored.length) {
      this.#news = [...this.#news, ...stored];
      if (!welcome) this.#sent = undefined;
    }
    const changes = parts('changes').flatMap(decodeChanges);
    if (changes.length) {
      for (const change of changes) raise(epoch.stored, change);
      if (epoch.editor.merge(changes).length) return this.#lose('The room has changes that cannot be taken in here');
      if (epoch.editor.incomplete) return this.#connection?.close(); // something was lost on the way
    }
    if (refused) return this.#lose(refused[0]?.[2] ?? 'The room does not take what was written here');
    for (const sign of signs) this.#presence?.receive(sign);
    if (wait !== undefined) setTimeout(() => { this.#sent = undefined; this.#sending.ask(); }, wait);
    this.#keepLater();
    this.#sending.ask();
    this.#tell();
  }

  // This is the first time, or the history was begun anew. Then what was written here before is done to the new document as
  // well, if the room still knows what others had done until then.
  async #move(number: number, former: readonly FormerEpoch[], parts: Message['parts']): Promise<void> {
    const base = parts('base')[0], old = this.#epoch;
    if (!base) throw new TypeError('There is no document');
    const original = await this.#options.open(base), pasts: Past<D>[] = [];
    for (const [i, { epoch, people: owners }] of old ? former.entries() : []) {
      const people = i ? new People() : old!.people, began = parts(`base.${i}`)[0];
      people.addAll(owners);
      pasts.push({
        epoch, people, original: i && began ? await this.#options.open(began) : old!.original,
        changes: parts(`changes.${i}`).flatMap(decodeChanges),
      });
    }
    await this.#keeping.settle();

    // From here on nothing can be written in between.
    const people = new People(), client = newClient(), [past] = pasts;
    people.add(client, this.#me);
    const editor = editorOf(this.#options, original, { epoch: number, client, people, changes: [] });
    if (old && past) {
      for (const change of past.changes) raise(old.stored, change);
      old.editor.merge(past.changes);
    }
    const late = old ? old.editor.changes(Object.fromEntries(old.stored)) : [];
    try {
      if (late.length && !past) throw new TypeError('What it was written to is gone');
      if (late.length) editor.apply(carry(this.#options, pasts, late, this.#me));
      if (past && old!.editor.selection !== undefined && pasts.length === 1) editor.selection = old!.editor.selection;
    } catch (error) {
      this.#options.lost?.(old!.editor.document, String(error));
    }
    this.#kept = editor.version;
    this.#news = [];
    this.#use({ number, original, editor, people, stored: new Map() });
    // Before any of it is sent: or it would be done once more after this page was closed now.
    const { prefix } = this.#seat, { storage } = this.#options;
    const first = { head: this.#head(people.list(), []), blobs: { changes: [encodeChanges(editor.changes())] } };
    try {
      if (this.#journal) await this.#journal.begin(number, base, first);
      else this.#journal = await Journal.create(storage, number, base, prefix, first);
      this.#isKept = true;
      this.#records = 1;
      this.#keeping.ask();                 // what was written meanwhile
    } catch {
      this.#isKept = false;
      this.#journal = undefined;
      await empty(storage, prefix).catch(() => {});
    }
  }

  // Goes on with the document of the room, as if there had never been anything here.
  #lose(reason: string): void {
    const { document } = this.#epoch!.editor, unsaved = this.#unsaved();
    this.#presence?.close();
    this.#epoch = this.#presence = undefined;
    this.#connection?.close();
    if (unsaved) this.#options.lost?.(document, reason);
  }

  // Only one's own can be: all others have come from the room.
  #unsaved(): number {
    const { editor, stored, own } = this.#epoch ?? {}, history = editor?.at().inside.history;
    return history ? own!.reduce((sum, client) => sum + Math.max(0, history.known(client) - (stored!.get(client) ?? 0)), 0) : 0;
  }

  // ---- what other pages have left behind ----

  async #rescue(): Promise<void> {
    if (this.#rescued) return;
    const seats = await freeSeats(this.#options.storage);
    try {
      for (const seat of seats) if (!this.#isClosed) await this.#rescueFrom(seat);
    } finally {
      this.#rescued = undefined;
      for (const { release } of seats) release();
    }
  }

  async #rescueFrom(seat: Seat): Promise<void> {
    const { who: _, ...options } = this.#options, { storage } = options, journal = await Journal.open(storage, seat.prefix);
    if (journal && (await read(journal)).unsent) {
      const link = (this.#rescued = new Link(options, { ...seat, release: () => {} }));
      await link.#begin();
      await new Promise<void>((resolve) => void link.subscribe(({ isOnline, unsaved }) => {
        if (link.#isClosed || (isOnline && !unsaved)) resolve();
      }));
      if (link.#isClosed) return;
      await link.close();
    }
    await empty(storage, seat.prefix);
  }
}

// Counts the changes that this one makes up, if they are more than were counted.
const raise = (counts: Map<number, number>, change: Change): void =>
  void counts.set(change.client, Math.max(change.seq + countOf(change) - 1, counts.get(change.client) ?? 0));

// ---- the journal of a browser ----

interface JournalHead {
  readonly me: string;
  readonly people?: Owners;
  readonly stored?: Counts;
}

async function read(journal: Journal) {
  const people = new People(), changes: Change[] = [], stored = new Map<number, number>(), counts = new Map<number, number>();
  const entries = await journal.entries();
  let me = '';
  for (const { head, parts } of entries) {
    const entry = head as unknown as JournalHead;
    me = entry.me;
    people.addAll(entry.people ?? []);
    for (const [client, count] of entry.stored ?? []) stored.set(client, count);
    for (const change of parts('changes').flatMap(decodeChanges)) {
      changes.push(change);
      raise(counts, change);
    }
  }
  // What came from others came from the room.
  for (const [client, count] of counts) if (people.of(client) !== me) stored.set(client, count);
  const unsent = [...counts].some(([client, count]) => count > (stored.get(client) ?? 0));
  return { me, people, changes, stored, unsent, records: entries.length };
}

// ---- seats ----

interface Seat {
  readonly number: number;
  readonly prefix: string;
  readonly release: () => void;
}

async function claimSeat(storage: Storage, number: number): Promise<Seat | undefined> {
  const release = await storage.claim(`seat.${number}`);
  return release && { number, prefix: `${number}.`, release };
}

const usedSeats = async (storage: Storage): Promise<number[]> =>
  [...new Set((await storage.names()).flatMap((name) => /^(\d+)\./.exec(name)?.[1] ?? []))].map(Number).sort((a, b) => a - b);

async function freeSeats(storage: Storage): Promise<Seat[]> {
  const seats = await Promise.all((await usedSeats(storage)).map((number) => claimSeat(storage, number)));
  return seats.flatMap((seat) => seat ?? []);
}

// One that somebody has left, with what is there, or a new one.
async function takeSeat(storage: Storage): Promise<Seat> {
  const used = await usedSeats(storage);
  for (const number of used) {
    const seat = await claimSeat(storage, number);
    if (seat) return seat;
  }
  for (let number = 1; ; number++) {
    const seat = used.includes(number) ? undefined : await claimSeat(storage, number);
    if (seat) return seat;
  }
}

async function empty(storage: Storage, prefix: string): Promise<void> {
  const names = (await storage.names()).filter((name) => name.startsWith(prefix));
  // The head first, or there would be one of something that is not there.
  for (const name of names.sort((a, b) => Number(b.endsWith('head')) - Number(a.endsWith('head')))) await storage.remove(name);
}
