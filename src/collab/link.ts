// The side of whoever edits: gets the document from a room and goes on being connected to it, for days. One can write at any
// time. What is written is kept in this browser first, and sent until the room says that it is stored, whatever happens in
// between: no network, a server that stops, a page that is closed in the middle of a word.
//
//   const link = await Link.open({ storage, connect: () => …a connection…, edit: editDocument, who });
//   link.subscribe(({ editor, isOnline, unsaved }) => …);     // a store: the editor comes when there is something to edit
//
// Each page that has a document open has a seat of its own in the storage, and a client number that nobody ever has again:
// two pages of the same person are like two people. What was left behind by a page that is gone is sent by the next one.
//
// Nothing that was written here and is not confirmed is ever thrown away, whatever the room says. If it does not take it, it stays
// in the storage until the application has seen to it (`lost`).
import { decodeChanges, encodeChanges, readChanges } from '../core/edit/binary/index.ts';
import type { Change, Version } from '../core/edit/change.ts';
import type { Editor, Session } from '../core/edit/editor.ts';
import { isSign, Presence, type Person, type PresenceOptions } from '../core/edit/presence.ts';
import { Pulse } from '../core/edit/pulse.ts';
import { newClient } from '../core/edit/replica.ts';
import { lastSeqOf } from '../core/edit/typing.ts';
import { carry, type Past } from './carry.ts';
import type { Connection } from './connection.ts';
import { editorOf, People, unpackDocument, type Documents, type Owners } from './documents.ts';
import { eraOf, type Era } from './eras.ts';
import { Journal } from './journal.ts';
import { pack, unpack, type Blobs, type Message } from './message.ts';
import { Moments } from './moments.ts';
import { inPortions } from './portions.ts';
import { claimSeat, emptySeat, newSeat, readSeat, takeSeat, usedSeats, type JournalHead, type Seat } from './seats.ts';
import type { Storage } from './storage.ts';
import { difference, fromRoom, speaks, type Counts, type FromRoom, type ToRoom } from './words.ts';

export interface LinkOptions<D, S = unknown> extends Documents<D, S> {
  readonly storage: Storage;               // of this browser, for this document and this person
  readonly connect: () => Connection | Promise<Connection>;
  readonly who?: Person;                   // the name and color for the others. Without it, one is not seen and sees nobody
  readonly presence?: PresenceOptions;
  readonly every?: number;                 // milliseconds between two messages, at least. Default 50
  // What was written here cannot be brought into the document any more: the history it belongs to is gone, or the room does not
  // take it. This is the document with it, for the person to save. The link goes on with that of the room. Until this is done
  // (what it returns is fulfilled), it stays in the storage. A page that is opened later tries once more to send it, and calls
  // this again; so without a `lost` it is there until the storage is deleted.
  readonly lost?: (document: D, reason: string) => void | Promise<void>;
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
  // This page has an older version than the room, and has to be loaded again. One can go on writing until then: it is kept, and
  // the new page sends it. If the page is the later one, it only waits for the room to be brought up to date (`isOnline`).
  readonly mustReload: boolean;
}

// When a document was like what. With a `version` of another epoch than the present one it is found by `Link.era`.
export interface PastMoment {
  readonly epoch: number;
  readonly time: number;
  readonly name?: string;
  readonly version: Version;
}

interface Epoch<D, S> {
  readonly number: number;
  readonly original: D;
  readonly editor: Editor<D, S>;
  readonly people: People;
  readonly own: readonly number[];         // the client numbers with which something was written here
  readonly stored: Map<number, number>;    // and how many changes of each the room has said to be stored
}
interface Answer {
  readonly head: NonNullable<FromRoom['answer']>;
  readonly parts: Message['parts'];
}

const SILENCE = 45_000, ALIVE = 15_000, SLOW = 30_000, LONGEST_WAIT = 60_000, MANY_RECORDS = 200, TOO_MANY_RECORDS = 5000;
const MUCH = 2e7;                          // bytes: of more than that a part is sent first

export class Link<D, S = unknown> {
  readonly ready: Promise<Editor<D, S>>;   // the first editor
  readonly #options: LinkOptions<D, S>;
  #seat: Seat;
  readonly #listeners = new Set<(state: LinkState<D, S>) => void>();
  readonly #keeping = new Pulse(0, () => this.#keep());
  readonly #sessions = new Pulse(1000, () => this.#keepSession());
  readonly #sending: Pulse;
  readonly #timer: ReturnType<typeof setInterval>;
  #ready!: (editor: Editor<D, S>) => void;
  #beginning: Promise<void> | undefined;   // with what is in the storage
  #epoch: Epoch<D, S> | undefined;
  #presence: Presence<S> | undefined;
  #journal: Journal | undefined;
  #base: Uint8Array | undefined;           // of an epoch that the journal has not begun yet
  #kept: Version = {};                     // what is in the journal
  #records = 0;                            // in how many pieces
  #later: ReturnType<typeof setTimeout> | undefined; // when what others did is put there as well
  #news: Counts = [];                      // what the room has said since, for the journal
  #me = '';                                // who one is, says the room
  #mayWrite = true;
  #mustReload = false;
  #isFresh = false;                        // what is here does not fit what the room says, so everything is asked for again
  #intakes = 0;                            // how many messages with changes are being taken in
  #asking: { readonly id: number; readonly done: (answer: Answer) => void; readonly failed: (error: Error) => void } | undefined;
  #answers = 0;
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
  #isRescuing = false;
  #helps: Link<D, S> | undefined;          // whom, if this is such a one
  readonly #aside = new Set<Seat>();       // with what the room did not take, until the application has seen to it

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
    try {
      await link.#begin();
    } catch (error) {
      await link.close();
      throw error;
    }
    return link;
  }

  get state(): LinkState<D, S> {
    const { editor } = this;
    return {
      ...(editor && { editor }), ...(this.#presence && { presence: this.#presence }),
      isOnline: this.#isOnline, unsaved: this.#unsaved(), isKept: this.#isKept, mayWrite: this.#mayWrite, mustReload: this.#mustReload,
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

  // ---- versions ----

  // Which versions there were, the oldest first, for as long as the room keeps them. Needs the room.
  async moments(): Promise<readonly PastMoment[]> {
    const { head: { eras = [] } } = await this.#ask({});
    return eras.flatMap(({ epoch, marks }) => new Moments(marks).all.map((moment) => ({
      epoch, time: moment.time, ...(moment.name !== undefined && { name: moment.name }), get version() { return moment.version; },
    })));
  }

  // Everything that was done in an epoch, for `compare(era.at(moment.version), era.at())`. The present one is here. One that is
  // over is fetched, and gone when nobody holds on to it.
  async era(epoch = this.#epoch?.number): Promise<Era<D>> {
    const present = this.#epoch;
    if (present && epoch === present.number) {
      const { editor, people } = present;
      return { epoch, at: (version) => editor.at(version), personOf: (client) => people.of(client) };
    }
    const { head: { people }, parts } = await this.#ask({ ...(epoch !== undefined && { epoch }) });
    if (!people || epoch === undefined) throw new Error('The room does not have that any more');
    return eraOf(this.#options, epoch, parts('base')[0]!, [{ head: { people }, parts: (name) => (name === 'changes' ? parts(name) : []) }]);
  }

  // One thing at a time.
  async #ask(what: { readonly epoch?: number }): Promise<Answer> {
    if (!this.#isOnline || this.#asking) throw new Error(this.#asking ? 'Something else is being asked for' : 'There is no connection to the room');
    return new Promise((done, failed) => {
      const id = ++this.#answers;
      this.#asking = { id, done, failed };
      this.#send({ ask: { id, ...what } });
    });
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
    this.#disconnect();
    this.#isOnline = false;
    this.#tell();
    await this.#beginning?.catch(() => {}); // or it would not know yet that there is something unsaved in its seat
    await this.#rescued?.close();
    await this.flush();
    this.#keeping.stop();
    this.#sessions.stop();
    if (this.#helps && !this.#unsaved()) await emptySeat(this.#options.storage, this.#seat.prefix).catch(() => {});
    this.#seat.release();
    for (const { release } of this.#aside) release();
    this.#aside.clear();
  }

  #tell(): void {
    const { state } = this;
    for (const run of [...this.#listeners]) run(state);
  }

  // ---- what is kept here ----

  #begin(): Promise<void> {
    return (this.#beginning = this.#read());
  }

  async #read(): Promise<void> {
    const { storage } = this.#options, { prefix } = this.#seat;
    try {
      const journal = await Journal.open(storage, prefix);
      if (journal) {
        const [{ me, people, changes, stored, own, records }, base, session] = await Promise.all([
          readSeat(journal), journal.base(), storage.read(`${prefix}session`),
        ]);
        this.#me = me;
        const original = await unpackDocument(this.#options, base), number = journal.epoch, client = newClient();
        people.add(client, me);
        const editor = editorOf(this.#options, original, {
          epoch: number, client, people, changes, ...(session && { session: unpack(session).head as unknown as Session }),
        });
        this.#journal = journal;
        this.#use({ number, original, editor, people, stored, own: [...new Set([...own, editor.client])] });
        this.#kept = editor.version;
        this.#records = records;
        if (records > MANY_RECORDS) await this.#keepAll(journal, this.#epoch!);
      }
    } catch {
      // It cannot be read, or not by this version. The room has all but what was never sent, and that may be in there: so it is
      // left as it is, and there is another seat.
      this.#journal = undefined;
      this.#isKept = false;
      this.#seat.release();
      this.#seat = await newSeat(storage);
    }
    void this.#connect();
  }

  #use(epoch: Epoch<D, S>): void {
    const { editor } = epoch;
    this.#epoch = epoch;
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
    return { me: this.#me, own: this.#epoch?.own ?? [], ...(people.length && { people }), ...(stored.length && { stored }) };
  }

  // Everything that is new, others' changes as well: so there is something to open where there is no network.
  async #keep(): Promise<void> {
    const epoch = this.#epoch, base = this.#base;
    if (!epoch || (!base && !this.#journal)) return;
    const { editor, people } = epoch, { version } = editor, stored = this.#news, wasKept = this.#isKept;
    this.#news = [];
    try {
      if (base) await this.#beginJournal(epoch, base);
      else if (wasKept && this.#records < TOO_MANY_RECORDS) {
        const changes = editor.changes(this.#kept), isNew = ({ client }: Change): boolean => !Object.hasOwn(this.#kept, client);
        if (!changes.length && !stored.length) return;
        const owners = people.list(new Set(changes.filter(isNew).map(({ client }) => client)));
        await this.#journal!.append(this.#head(owners, stored), { changes: changes.length ? [encodeChanges(changes)] : [] });
        this.#records++;
      } else await this.#keepAll(this.#journal!, epoch); // for nobody knows what became of it the last time
      this.#kept = version;
      this.#isKept = true;
    } catch {
      this.#news = [...stored, ...this.#news];
      this.#isKept = false;
      this.#failed = performance.now();
      // What is there is from the epoch before, and in the room by now. It would be done once more.
      if (base && !this.#unsaved()) await emptySeat(this.#options.storage, this.#seat.prefix).then(() => { this.#journal = undefined; }, () => {});
    }
    if (this.#isKept !== wasKept) this.#tell();
  }

  async #beginJournal(epoch: Epoch<D, S>, base: Uint8Array): Promise<void> {
    const { number, people, stored, editor } = epoch, { prefix } = this.#seat;
    const first = { head: this.#head(people.list(), [...stored]), blobs: { changes: [encodeChanges(editor.changes())] } };
    if (this.#journal) await this.#journal.begin(number, base, first);
    else this.#journal = await Journal.create(this.#options.storage, number, base, prefix, first);
    this.#base = undefined;
    this.#records = 1;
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
    if (this.#isClosed || this.#connection) return this.#disconnect(connection);
    this.#connection = connection;
    this.#began = this.#heard = performance.now();
    this.#sent = undefined;
    connection.onclose = () => this.#disconnected(connection);
    connection.onmessage = (message) => {
      this.#heard = performance.now();
      this.#turn = this.#turn.then(async () => {
        if (this.#connection === connection) await this.#receive(message);
      }).catch(() => this.#disconnect(connection)); // it is damaged, or nonsense. Next time comes what is missing
    };
    const epoch = this.#epoch;
    this.#asked = epoch?.editor.version ?? {};
    this.#send({ hello: {
      speaks: speaks(this.#options), ...(epoch && { epoch: epoch.number }), version: this.#asked, ...(this.#isFresh && epoch && { all: true }),
    } });
  }

  // A connection is the application's, and may already be gone.
  #disconnect(connection = this.#connection): void {
    try { connection?.close(); } catch { /* as it should be */ }
    if (connection) this.#disconnected(connection);
  }

  #disconnected(connection: Connection): void {
    if (this.#connection !== connection) return;
    this.#connection = undefined;
    this.#isOnline = false;
    this.#asking?.failed(new Error('The connection was lost'));
    this.#asking = undefined;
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
    try {
      this.#connection?.send(pack(head, blobs));
    } catch {
      this.#disconnect();
    }
  }

  // Everything the room does not have, at once: what is in one message is stored as a whole or not at all. What is written
  // meanwhile goes when that is stored.
  async #sendChanges(): Promise<void> {
    const epoch = this.#epoch, connection = this.#connection;
    if (!epoch || !this.#isOnline || !this.#mayWrite || this.#sent !== undefined || !this.#unsaved()) return;
    this.#sent = performance.now();
    const parts: Uint8Array[] = [];
    let size = 0;
    await inPortions(unsentOf(epoch), (portion) => {
      const part = encodeChanges(portion);
      if (size && size + part.length > 2 * MUCH) return false; // a film goes by itself
      parts.push(part);
      return (size += part.length) < MUCH;
    });
    if (this.#connection === connection) this.#send({}, { changes: parts });
  }

  #look(): void {
    const now = performance.now(), connection = this.#connection;
    if (!this.#isKept && now - this.#failed > ALIVE) this.#keeping.ask();
    if (!connection) return;
    if (now - this.#heard > SILENCE || (this.#sent !== undefined && now - this.#sent > SLOW && now - this.#heard > SLOW)) this.#disconnect();
    else if (now - this.#told > ALIVE) this.#send({});
  }

  // ---- what the room says ----

  // If it makes no sense, the connection is closed, and nothing here is any different, but for changes that make sense by
  // themselves. What makes sense and does not go with what is here is a reason to ask for everything once more.
  async #receive(message: Uint8Array): Promise<void> {
    const { head, parts } = unpack(message), said = fromRoom(head), { differs, welcome, signs = [], refused, wait, answer } = said;
    if (differs || (welcome && difference(speaks(this.#options), welcome.speaks))) {
      this.#mustReload = difference(speaks(this.#options), differs ?? welcome!.speaks) < 0;
      return this.#disconnect();
    }
    if (answer) {
      if (answer.id !== this.#asking?.id) return;
      this.#asking.done({ head: answer, parts });
      this.#asking = undefined;
      return;
    }
    if (!welcome && !this.#isOnline) {
      if (Object.keys(head).length) throw new TypeError('Nobody says this first');
      return;
    }
    if (welcome) {
      this.#me = welcome.person;
      this.#mayWrite = welcome.mayWrite;
      this.#mustReload = false;
    }
    if (welcome && (this.#isFresh || welcome.epoch !== this.#epoch?.number)) await this.#move(welcome, said, parts);
    else {
      // Somebody may have pasted a hundred pages. What others write meanwhile does not wait until those are in.
      const connection = this.#connection, work = this.#takeIn(this.#epoch!, said, parts('changes')).then((fits) => {
        if (!fits && this.#connection === connection) this.#askAnew();
        return fits;
      });
      if (!welcome) work.catch(() => { if (this.#connection === connection) this.#disconnect(); });
      else if (!(await work)) return;
    }
    if (welcome) {
      this.#isFresh = false;
      this.#isOnline = true;
      this.#presence?.repeat();
      void this.#rescue();
    }
    if (refused) return this.#giveUp(refused[0]?.[2] ?? 'The room does not take it');
    for (const sign of signs) if (isSign(sign)) this.#presence?.receive(sign);
    if (wait !== undefined) setTimeout(() => { this.#sent = undefined; this.#sending.ask(); }, Math.min(wait, LONGEST_WAIT));
    this.#keepLater();
    this.#sending.ask();
    this.#tell();
  }

  #askAnew(): void {
    this.#isFresh = true;
    this.#disconnect();
  }

  // Changes, and how much of one's own is stored. False if that does not go with what is here.
  async #takeIn(epoch: Epoch<D, S>, { stored = [], people = [], welcome }: FromRoom, parts: readonly Uint8Array[]): Promise<boolean> {
    const { editor, own } = epoch, isOver = (): boolean => this.#epoch !== epoch || this.#isClosed, known = inBoth(epoch), wasAway = welcome && this.#unsaved() > 0;
    if (stored.some(([client, count]) => !own.includes(client) && count < (this.#asked[client] ?? 0))) return false; // it has lost them
    epoch.people.addAll(people);
    if (!welcome && this.#confirm(epoch, stored)) this.#sent = undefined;
    function* changes() { for (const part of parts) yield* readChanges(part); }
    let isRefused = false;
    this.#intakes++;
    try {
      await inPortions(changes(), (portion) => {
        if (isOver()) return false;
        mustBeStored(epoch, stored, portion);
        return !(isRefused = editor.merge(portion).length > 0);
      });
    } finally {
      this.#intakes--;
    }
    if (isOver()) return true;
    if (welcome) this.#confirm(epoch, stored); // some of it may only have come now
    if (wasAway && !isRefused) editor.reunite(known, own);
    this.#keepLater();
    return !isRefused && (this.#intakes > 0 || !editor.incomplete);
  }

  // Only what is known here can be stored there. Whatever else somebody says, it is not true of what is written next.
  #confirm({ editor, own, stored }: Epoch<D, S>, said: Counts): boolean {
    const { version } = editor, news = said.filter(([client]) => own.includes(client)).map(([client, count]) => [client, Math.min(count, version[client] ?? 0)] as const);
    for (const [client, count] of news) stored.set(client, count);
    this.#news = [...this.#news, ...news];
    return news.length > 0;
  }

  // This is the first time, or the history was begun anew, or what is here did not go with what the room said. Then what was
  // written here before is done to the new document as well, if the room still knows what others had done until then.
  async #move(
    { epoch: number, former = [] }: NonNullable<FromRoom['welcome']>, { people: owners = [], stored = [] }: FromRoom, parts: Message['parts'],
  ): Promise<void> {
    const changes = parts('changes').flatMap(decodeChanges);
    const base = parts('base')[0], old = this.#epoch, people = new People(), client = newClient();
    if (!base) throw new TypeError('There is no document');
    const original = await unpackDocument(this.#options, base), pasts: Past<D>[] = [];
    for (const [i, { epoch, people: owners }] of old ? former.entries() : []) {
      const people = new People(), began = parts(`base.${i}`)[0], changes = parts(`changes.${i}`).flatMap(decodeChanges);
      if (i ? !began : epoch !== old!.number) throw new TypeError('Something is missing');
      people.addAll(owners);
      if (!i) for (const client of old!.own) people.add(client, this.#me); // the room need not have heard of all of them
      pasts.push({ epoch, people, original: began ? await unpackDocument(this.#options, began) : old!.original, changes });
    }
    if (old) mustBeStored(old, stored, pasts[0]?.changes ?? (old.number === number ? changes : []));
    people.addAll(owners);
    people.add(client, this.#me);
    const editor = editorOf(this.#options, original, { epoch: number, client, people, changes: [] });
    await this.#keeping.settle();

    // From here on nothing can be written in between. What was carried over is done to the document that the epoch began with, as if
    // it had been at the same time as what others have done since.
    const isSame = old?.number === number, own = [...(isSame ? old.own : []), client], GONE = 'What it was written to is gone';
    if (old) this.#confirm(old, stored);
    const late = old ? unsentOf(old) : [];
    let lost = late.length && !isSame && !pasts.length ? GONE : undefined;
    if (late.length && pasts.length) {
      try {
        editor.apply(carry(this.#options, pasts, late, inBoth(old!), this.#me));
      } catch (error) {
        lost = error instanceof Error ? error.message : String(error);
      }
    }
    if (editor.merge(changes).length || editor.incomplete) throw new TypeError('The room has changes that make no sense');
    if (isSame && (editor.merge(late).length || editor.incomplete)) lost = GONE;
    if (late.length && lost === undefined) editor.reunite(isSame ? inBoth(old) : {}, own);
    if (lost !== undefined) await this.#setAside(old!, lost);
    // One is where one was, if that can be found.
    const was = old?.editor.selection;
    if (isSame) editor.selection = was && editor.restore(old.editor.keep(was));
    else if (old && pasts.length === 1 && !old.editor.merge(pasts[0]!.changes).length) editor.selection = old.editor.selection; // which has gone along
    this.#news = [];
    this.#base = base;
    this.#use({ number, original, editor, people, own, stored: new Map(isSame ? old.stored : []) });
    // Before any of it is sent: or it would be done once more after this page was closed now.
    this.#keeping.ask();
    await this.#keeping.settle();
  }

  // The room does not take what was written here. So one goes on with its document, as if there had never been anything.
  async #giveUp(reason: string): Promise<void> {
    if (!this.#unsaved()) return this.#askAnew();
    await this.#setAside(this.#epoch!, reason);
    this.#presence?.close();
    this.#epoch = this.#presence = undefined;
    this.#disconnect();
  }

  // What cannot be brought into the document stays in its seat until the application has seen to it, and this goes on in another.
  // When it is done, nothing has been written since.
  async #setAside({ editor }: Epoch<D, S>, reason: string): Promise<void> {
    const { storage, lost } = this.#options, seat = this.#seat, next = await newSeat(storage), aside = (this.#helps ?? this).#aside;
    this.#keeping.ask();
    await this.#keeping.settle();
    this.#seat = next;
    this.#journal = undefined;
    aside.add(seat);
    if (lost) void (async () => {
      await lost(editor.document, reason);
      if (!aside.delete(seat)) return;     // this page is closed, and the seat may be somebody else's
      await emptySeat(storage, seat.prefix);
      seat.release();
    })().catch(() => {});
  }

  #unsaved(): number {
    const { editor, stored, own } = this.#epoch ?? {}, history = editor?.at().inside.history;
    return history ? own!.reduce((sum, client) => sum + Math.max(0, history.known(client) - (stored!.get(client) ?? 0)), 0) : 0;
  }

  // ---- what other pages have left behind ----

  // One seat after the other. What cannot be read stays where it is: it may be from a later version of the library.
  async #rescue(): Promise<void> {
    if (this.#isRescuing || this.#helps) return;
    this.#isRescuing = true;
    const { storage } = this.#options;
    try {
      for (const number of await usedSeats(storage)) {
        const seat = this.#isClosed ? undefined : await claimSeat(storage, number);
        if (seat) await this.#rescueFrom(seat).catch(() => seat.release());
      }
    } catch { /* The storage fails, and `isKept` says so. */ }
    this.#isRescuing = false;
  }

  async #rescueFrom(seat: Seat): Promise<void> {
    const { who: _, ...options } = this.#options, { storage } = options, journal = await Journal.open(storage, seat.prefix);
    if (!journal || !(await readSeat(journal)).unsent) {
      await emptySeat(storage, seat.prefix);
      return seat.release();
    }
    if (this.#isClosed) return seat.release();
    const link = (this.#rescued = new Link(options, seat));
    link.#helps = this;
    try {
      await link.#begin();
      await new Promise<void>((resolve) => void link.subscribe(({ isOnline, unsaved }) => { if (link.#isClosed || (isOnline && !unsaved)) resolve(); }));
    } finally {
      await link.close();
      this.#rescued = undefined;
    }
  }
}

// What is here and in the room. All that was not written here has come from there.
const inBoth = <D, S>({ editor, own, stored }: Epoch<D, S>): Version =>
  ({ ...editor.version, ...Object.fromEntries(own.map((client) => [client, stored.get(client) ?? 0])) });
const unsentOf = <D, S>(epoch: Epoch<D, S>): Change[] => epoch.editor.changes(inBoth(epoch));

// A room that has changes with the numbers of this page says so, or somebody is making them up. They would be in the way of what
// was written here.
function mustBeStored<D, S>({ own, stored }: Epoch<D, S>, said: Counts, changes: readonly Change[]): void {
  const counts = new Map([...stored, ...said]);
  if (changes.some((change) => own.includes(change.client) && lastSeqOf(change) > (counts.get(change.client) ?? 0))) {
    throw new TypeError('These changes are not from here');
  }
}
