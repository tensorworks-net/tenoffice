// Where the people who edit a document meet: the side of the server, though it runs anywhere. It takes their changes, refuses
// what everybody would refuse, stores the rest and tells the others. It keeps a copy of the document of its own to do so.
//
//   const room = await Room.open({ storage, original: () => read(bytes), edit: editDocument });
//   room.join(connection, { person: 'ann' });          // whom the application has let in
//   room.editor.apply(…);                              // the server can edit as well
//
// What is promised: nothing is told to anybody, not even to whoever made it that it is safe, before it is stored. So if the
// server stops at any moment, nobody has anything of anybody else that is not in the storage, and everybody still has what
// they were not told of. There may only be one room for a document at a time.
//
// Whoever is let in may still be a stranger with bad intentions. They cannot do anything in the name of somebody else, nor
// disturb what the others do, nor make the room grow beyond their share (limits.ts).
import { encodeChanges, readChanges } from '../core/edit/binary/index.ts';
import { opLength, type Change, type Version } from '../core/edit/change.ts';
import type { Refused } from '../core/edit/check.ts';
import type { Editor } from '../core/edit/editor.ts';
import type { History } from '../core/edit/history.ts';
import { isTooMuch } from '../core/edit/pieces.ts';
import { isSign, type Person, type Sign } from '../core/edit/presence.ts';
import { Pulse } from '../core/edit/pulse.ts';
import { newClient } from '../core/edit/replica.ts';
import { countOf } from '../core/edit/typing.ts';
import type { Moment } from '../core/edit/versions.ts';
import type { Connection } from './connection.ts';
import { editorOf, packDocument, People, SERVER, unpackDocument, type Documents, type Owners } from './documents.ts';
import { eraOf, marksIn, readLog, type Log, type RecordHead, type StoredEra } from './eras.ts';
import { Journal, type Former } from './journal.ts';
import { Allowances, LIMITS, sizeOf, type Limits } from './limits.ts';
import { pack, unpack, type Blobs } from './message.ts';
import { Moments } from './moments.ts';
import { inPortions } from './portions.ts';
import type { Storage } from './storage.ts';
import { difference, fromGuest, speaks, type FormerEpoch, type FromRoom, type ToRoom } from './words.ts';

export interface RoomOptions<D> extends Documents<D> {
  readonly storage: Storage;               // of this document
  readonly original?: () => D | Promise<D>; // the document, if the storage has none yet
  readonly every?: number;                 // milliseconds between two messages to everybody. Default 50
  readonly limits?: Partial<Limits>;       // to what one person may do
  // After how many changes the history is begun anew, once nobody is here. Default 500,000
  readonly longest?: number;
  readonly keepFor?: number;               // how many milliseconds one that is over is kept for those who are away. Default 30 days
  readonly refused?: (person: string, refused: readonly Refused[]) => void; // what somebody has sent, for the log of the server
}

export interface Guest {
  readonly person: string;                 // an id that is always the same for them
  readonly who?: Person;                   // the name and color that others see, whatever they say themselves
  readonly mayWrite?: boolean;             // default true
}

interface Seat extends Guest {
  readonly connection: Connection;
  readonly clients: Set<number>;           // whose changes they send
  isIn: boolean;                           // they have said what they have, and got the rest
  isExpected: boolean;                     // they have not said it yet
  isAsking?: boolean;                      // something is being fetched for them
  heard: number;                           // when something last came from them, and when something was sent
  told: number;
  refused: number;                         // how many of their changes
  sign?: Sign;
  since?: Version | undefined;             // what they have got, if they are too slow for all that happens
}
// What waits to be stored, by whom it came.
interface Batch {
  readonly seat?: Seat;
  readonly counts: ReadonlyMap<number, number>; // how many changes of each there are with it
  readonly changes: readonly Uint8Array[]; // none, if all of it was here before
}

const DAY = 86_400_000, SILENCE = 45_000, ALIVE = 15_000, MANY_RECORDS = 500, TOO_MANY_RECORDS = 20_000, MOST_REFUSED = 20;
const WORDS = 1e6;                         // bytes that the words of a message may have. Bytes with them are counted apart
const SIGN = 10_000;                       // and those with a sign
const BUSY = 5000;                         // bytes that a millisecond counts: whoever keeps the room busy waits five times as long
const NUMBER = 200, REMEMBERED = 700;      // bytes that it takes to remember whose a client number is, and what words were formatted or deleted together

export class Room<D> {
  readonly closed: Promise<unknown>;       // fulfilled when it is over: with an error, if that is why. It can be opened again then
  readonly #options: RoomOptions<D>;
  readonly #journal: Journal;
  readonly #release: () => void;
  readonly #seats = new Set<Seat>();
  readonly #allowances: Allowances;
  readonly #pulse: Pulse;
  readonly #timer: ReturnType<typeof setInterval>;
  #editor!: Editor<D>;
  #people!: People;
  #stored!: Map<number, number>;           // how many changes of each are in the storage
  #brought!: Map<string, number>;          // how much of the memory the changes of each person take
  #batch: Batch[] = [];
  #own = 0;                                // how many changes of the server itself are stored or in the batch
  #signs = new Set<Seat>();                // who has a new one
  #records = 0;
  #moments = new Moments();
  #claimed: number[] = [];                 // client numbers that somebody has shown, with nothing written yet
  readonly #serving = new Map<string, Promise<void>>(); // what is being done for each person: one thing after the other
  readonly #taking = new Set<Promise<void>>(); // what has come and is not taken in as a whole yet. Nobody has heard of any of it
  #time = 0;                               // of the last record
  #state: 'open' | 'busy' | 'closed' = 'busy';
  #end!: (reason?: unknown) => void;

  private constructor(options: RoomOptions<D>, journal: Journal, release: () => void) {
    this.#options = options;
    this.#journal = journal;
    this.#release = release;
    this.#allowances = new Allowances({ ...LIMITS, ...options.limits });
    this.#pulse = new Pulse(options.every ?? 50, () => this.#flush().catch((error: unknown) => this.#stop(error)));
    this.#timer = setInterval(() => this.#look(), 1000);
    this.closed = new Promise((resolve) => { this.#end = resolve; });
  }

  static async open<D>(options: RoomOptions<D>): Promise<Room<D>> {
    const { storage, original } = options, release = await storage.claim('room');
    if (!release) throw new Error('This document is open in another room');
    let room: Room<D> | undefined;
    try {
      let journal = await Journal.open(storage);
      if (!journal && !original) throw new Error('There is no document in this storage');
      journal ??= await Journal.create(storage, newClient(), await packDocument(options, await original!()));
      room = new Room(options, journal, release);
      await room.#load();
      return room;
    } catch (error) {
      if (room) room.#stop(error);
      else release();
      throw error;
    }
  }

  get document(): D {
    return this.#editor.document;
  }

  // What is done with it goes to everybody like the changes of anyone else. There is another one after `shorten`.
  get editor(): Editor<D> {
    return this.#editor;
  }

  // Who is here: each once, whether they have it open once or twice.
  get guests(): readonly string[] {
    return [...new Set([...this.#seats].map(({ person }) => person))];
  }

  // Who has made the changes of a client number: for `compare`, say.
  personOf(client: number): string | undefined {
    return this.#people.of(client);
  }

  // Which versions there were since the history was begun, one every ten minutes, and those with a name.
  get moments(): readonly Moment[] {
    return this.#moments.all;
  }

  async name(name: string): Promise<void> {
    await this.settle();
    const time = Date.now();
    await this.#journal.append({ time, name }, {});
    this.#moments.add(time, this.#stored, name);
  }

  // Everything since the history was begun, and then what was before that, as far as it is kept: the latest first. What is over
  // is read when it is asked for, and the room does not keep it in mind.
  async *eras(): AsyncGenerator<StoredEra<D>> {
    const { epoch, former } = this.#journal, editor = this.#editor, people = this.#people;
    yield { epoch, moments: this.moments, at: (version) => editor.at(version), personOf: (client) => people.of(client) };
    for (const { epoch } of former) yield await eraOf(this.#options, epoch, await this.#journal.base(epoch), await this.#journal.entries(epoch));
  }

  // ---- opening and closing ----

  async #load(): Promise<void> {
    const document = await unpackDocument(this.#options, await this.#journal.base()), { epoch } = this.#journal, entries = await this.#journal.entries();
    const { people, changes, stored, moments, time } = readLog(epoch, entries);
    this.#people = people;
    this.#stored = stored;
    this.#moments = moments;
    this.#time = time;
    this.#records = entries.length;
    this.#brought = new Map();
    for (const [person, ...clients] of people.list()) this.#bring(person, NUMBER * clients.length);
    for (const change of changes) this.#bring(people.of(change.client) ?? '', costOf(change));
    this.#editor = editorOf<D, unknown>(this.#options, document, { epoch, people, changes, client: SERVER, waits: false });
    for (const [person, ...clients] of people.list()) this.#bring(person, this.#rememberedFor(clients));
    this.#own = stored.get(SERVER) ?? 0;
    this.#editor.on(({ origin }) => { if (origin !== 'remote') this.#takeOwn(); });
    if (this.#records > MANY_RECORDS) await this.#rewrite();
    this.#state = 'open';
  }

  // What is stored, as one record, which is read ten times as fast and is a tenth as long.
  async #rewrite(): Promise<void> {
    const head: RecordHead = { time: this.#time, people: this.#people.list(), moments: this.#moments.marks };
    await this.#journal.rewrite(head, { changes: this.#since({}).changes });
    this.#records = 1;
  }

  // Fulfilled when all that has come is taken in and stored. While somebody pastes a hundred pages, `document` has some of them
  // before it has them all: so this is for whoever makes a file of it.
  async settle(): Promise<void> {
    do {
      await Promise.all(this.#taking);
      await this.#pulse.settle();
    } while (this.#taking.size);
  }

  // Nobody can come in any more, and what has come is stored.
  async close(): Promise<void> {
    if (this.#state === 'closed') return;
    this.#state = 'busy';
    try {
      await this.settle();
      if (this.#records > MANY_RECORDS) await this.#rewrite();
      this.#stop();
    } catch (error) {
      this.#stop(error);
    }
  }

  // If something cannot be stored, nobody knows what is in the storage. So this is over; whoever opens it anew will see.
  #stop(reason?: unknown): void {
    if (this.#state === 'closed') return;
    this.#state = 'closed';
    this.#pulse.stop();
    clearInterval(this.#timer);
    this.#sendAway();
    this.#release();
    this.#end(reason);
  }

  // Begins the history anew: the document goes on as it is, and what was done to it so far can no longer be undone. Those who
  // are here open it again, and lose what they could undo as well; so it is best done when nobody is. Who was away brings
  // over what they did meanwhile, for the old history is kept a while.
  async shorten(): Promise<void> {
    if (this.#state !== 'open') return;
    this.#state = 'busy';
    try {
      await this.settle();
      let base: Uint8Array;
      try {
        base = await packDocument(this.#options, this.document);
      } catch (error) {
        this.#state = 'open'; // nothing has happened yet
        throw error;
      }
      if (this.#records > 1) await this.#rewrite(); // it is kept a while, and is much shorter so
      const now = Date.now(), { keepFor = 30 * DAY } = this.#options;
      const former: Former[] = [{ epoch: this.#journal.epoch, until: now }, ...this.#journal.former.filter(({ until }) => now - until < keepFor)];
      this.#sendAway();                    // they will be back
      await this.#journal.begin(newClient(), base, undefined, former);
      await this.#load();
    } catch (error) {
      if (this.#state === 'busy') this.#stop(error);
      throw error;
    }
  }

  // ---- people ----

  // Lets somebody in. Who that is, and whether they may, is for the application to find out before. Whatever they send, this
  // is never an error: the worst that happens is that the connection is closed.
  join(connection: Connection, guest: Guest): void {
    const now = performance.now(), { seats } = { ...LIMITS, ...this.#options.limits };
    const seat: Seat = { ...guest, connection, clients: new Set(), isIn: false, isExpected: true, heard: now, told: now, refused: 0 };
    if (this.#state !== 'open' || [...this.#seats].filter(({ person }) => person === guest.person).length >= seats) return this.#close(seat);
    this.#seats.add(seat);
    connection.onmessage = (message) => {
      if (this.#state !== 'open' || !this.#seats.has(seat)) return;
      this.#receive(seat, message).catch(() => this.#close(seat)); // it is damaged, or no message at all
    };
    connection.onclose = () => this.#leave(seat);
  }

  #leave(seat: Seat): void {
    if (!this.#seats.delete(seat)) return;
    const { sign } = seat;
    this.#signs.delete(seat);
    if (sign) this.#tellAll({ signs: [{ client: sign.client, time: sign.time + 0.5 }] });
    if (!this.#seats.size && this.#isLong) this.shorten().catch(() => {}); // `closed` tells
  }

  // Too long for those who open it, or somebody is about to have no room left.
  get #isLong(): boolean {
    const { longest = 500_000, limits: { inAll = LIMITS.inAll } = {} } = this.#options;
    return [...this.#stored.values()].reduce((sum, count) => sum + count, 0) > longest || Math.max(...this.#brought.values()) > inAll / 2;
  }

  // A connection is the application's, and what is wrong with one is nothing to the others.
  #close(seat: Seat): void {
    seat.isIn = false;                     // what else they have sent is not looked at
    try { seat.connection.close(); } catch { /* it is gone all the same */ }
    this.#leave(seat);
  }

  #sendAway(): void {
    const all = [...this.#seats];
    this.#seats.clear();
    for (const seat of all) this.#close(seat);
  }

  async #receive(seat: Seat, message: Uint8Array): Promise<void> {
    const { person } = seat, limits = { ...LIMITS, ...this.#options.limits };
    seat.heard = performance.now();
    if (message.length > limits.message) return this.#close(seat);
    const wait = this.#allowances.take(person, message.length);
    if (wait) return seat.isIn ? this.#say(seat, { wait }) : this.#close(seat);
    const { head, parts } = unpack(message, WORDS), { hello, sign, ask } = fromGuest(head);
    if (hello && seat.isExpected) {
      seat.isExpected = false;
      return this.#serve(seat, () => this.#welcome(seat, hello));
    }
    if (!seat.isIn) return;
    if (ask) {
      if (seat.isAsking) return this.#close(seat); // nobody who means well asks twice
      seat.isAsking = true;
      return this.#serve(seat, async () => { await this.#answer(seat, ask); seat.isAsking = false; });
    }
    const changes = parts('changes');
    if (changes.length) await this.#serve(seat, () => this.#take(seat, changes, message.length));
    if (isSign(sign) && message.length < SIGN && this.#seats.has(seat) && this.#mayUse(seat, sign.client)) this.#show(seat, sign);
  }

  // For each person one thing after the other, however often they are here: what is fetched for them is in the memory until it
  // is sent. It counts, too, or they could ask for it over and over. And of what they did, the second builds on the first.
  async #serve({ person }: Seat, work: () => Promise<void>): Promise<void> {
    const turn = (this.#serving.get(person) ?? Promise.resolve()).then(() => (this.#state === 'open' ? work() : undefined)), done = turn.catch(() => {});
    this.#serving.set(person, done);
    void done.then(() => { if (this.#serving.get(person) === done) this.#serving.delete(person); });
    return turn;
  }

  #show(seat: Seat, sign: Sign): void {
    // With this, everybody hears a number that nothing may have been written with yet. From now on it is theirs, or somebody
    // else could write with it first, and all that they did would be refused.
    if (this.#people.of(sign.client) === undefined) {
      if (!this.#hasRoom(seat.person, NUMBER)) return;
      this.#people.add(sign.client, seat.person);
      this.#bring(seat.person, NUMBER);
      this.#claimed.push(sign.client);
    }
    seat.sign = seat.who && sign.who ? { ...sign, who: seat.who } : sign;
    this.#signs.add(seat);
    this.#pulse.ask();
  }

  #mayUse({ person }: Seat, client: number): boolean {
    return client !== SERVER && client !== this.#journal.epoch && [undefined, person].includes(this.#people.of(client));
  }

  // What somebody lacks who has just come. Whoever still has a former epoch gets what was done in that and those after it, to
  // bring over what they did themselves (carry.ts).
  async #welcome(seat: Seat, { speaks: theirs = [0, 0, 0], epoch, version, all = false }: NonNullable<ToRoom['hello']>): Promise<void> {
    const ours = speaks(this.#options);
    if (difference(ours, theirs)) return this.#say(seat, { differs: ours }); // and they are not in
    const { person, mayWrite = true } = seat, now = this.#journal.epoch, blobs = new Map<string, readonly Uint8Array[]>();
    const former: FormerEpoch[] = [], isBeginning = all || epoch !== now;
    // What is said of their version is about the epoch they have. If nobody knows that any more, there is nothing to say.
    let had: Pick<Log, 'people' | 'stored'> | undefined = epoch === now ? { people: this.#people, stored: this.#stored } : undefined;
    if (isBeginning) {
      blobs.set('base', [await this.#journal.base()]);
      const over = this.#journal.former;   // the latest first
      for (let i = over.findIndex((one) => one.epoch === epoch); i >= 0; i--) {
        const { epoch } = over[i]!, entries = await this.#journal.entries(epoch), log = readLog(epoch, entries);
        if (former.length) blobs.set(`base.${former.length}`, [await this.#journal.base(epoch)]);
        else had = log;
        blobs.set(`changes.${former.length}`, entries.flatMap(({ parts }) => parts('changes')));
        former.push({ epoch, people: log.people.list() });
      }
      if (this.#state !== 'open' || this.#journal.epoch !== now) return;
    }
    const { changes, people } = this.#since(isBeginning ? {} : version), signs = this.#allSigns;
    const own = (former[0]?.people ?? people).flatMap(([who, ...clients]) => (who === person ? clients : []));
    const named = new Set([...own, ...Object.keys(version).map(Number)]);
    if (epoch !== undefined) named.delete(epoch); // which everybody has
    const stored = [...named].flatMap((client) => {
      const ours = had?.stored.get(client) ?? 0;
      return had && (ours < (version[client] ?? 0) || had.people.of(client) === person) ? [[client, ours] as const] : [];
    });
    seat.isIn = true;
    const welcome = { speaks: ours, epoch: now, person, mayWrite, ...(former.length && { former }) };
    this.#sendMuch(seat, { welcome, stored, people, signs }, { ...Object.fromEntries(blobs), changes });
  }

  // Which moments there were, or an epoch that is over. The present one everybody has.
  async #answer(seat: Seat, { id, epoch }: NonNullable<ToRoom['ask']>): Promise<void> {
    const { epoch: now, former } = this.#journal;
    if (epoch !== undefined) {
      if (!former.some((one) => one.epoch === epoch)) return this.#say(seat, { answer: { id } });
      const [base, entries] = await Promise.all([this.#journal.base(epoch), this.#journal.entries(epoch)]);
      return this.#sendMuch(seat, { answer: { id, people: readLog(epoch, entries).people.list() } }, { base: [base], changes: entries.flatMap(({ parts }) => parts('changes')) });
    }
    const eras = [];
    for (const { epoch } of former.toReversed()) eras.push({ epoch, marks: marksIn(epoch, await this.#journal.entries(epoch)) });
    this.#sendMuch(seat, { answer: { id, eras: [...eras, { epoch: now, marks: this.#moments.marks }] } });
  }

  #sendMuch(seat: Seat, head: FromRoom, blobs?: Blobs): void {
    const message = pack(head, blobs);
    this.#allowances.charge(seat.person, message.length / 4);
    this.#send(seat, message);
  }

  get #allSigns(): Sign[] {
    return [...this.#seats].flatMap(({ sign }) => sign ?? []);
  }

  // The changes in the storage that somebody lacks, and whose they are.
  #since(version: Version): { readonly changes: Uint8Array[]; readonly people: Owners } {
    const changes = this.#history.between(version, Object.fromEntries(this.#stored));
    return { changes: changes.length ? [encodeChanges(changes)] : [], people: this.#people.list(new Set(changes.map(({ client }) => client))) };
  }

  // ---- changes ----

  get #history(): History {
    return this.#editor.at().inside.history;
  }

  // Takes in what somebody has done, between two portions of which others have their turn. Nobody hears of the first before the
  // last is in, and it is stored as a whole, or a table might be found half sorted. So it goes on to the end if they are gone.
  async #take(seat: Seat, parts: readonly Uint8Array[], sent: number): Promise<void> {
    const { person } = seat, { things } = { ...LIMITS, ...this.#options.limits }, wait = this.#allowances.take(person, 0);
    if (!seat.isIn) return;
    if (wait) return this.#say(seat, { wait }); // there was more before it, which has kept the room busy
    const taken: Uint8Array[] = [], counts = new Map<number, number>();
    function* changes() { for (const part of parts) yield* readChanges(part, things); }
    let cost = -sent;                      // which has been counted
    const work = inPortions(changes(), (portion) => {
      for (const change of portion) cost += costOf(change);
      const news = this.#takePortion(seat, portion, counts);
      if (news.length) taken.push(encodeChanges(news));
      return seat.isIn;
    }).then((spent) => this.#allowances.charge(person, Math.max(0, cost) + BUSY * spent)).finally(() => {
      this.#taking.delete(done);
      this.#batch.push({ seat, counts, changes: taken });
      this.#takeOwn();
    });
    const done = work.catch(() => {});
    this.#taking.add(done);
    try {
      await work;
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      this.#refuse(seat, [{ change: { client: 0, seq: 0, after: {}, ops: [] }, reason: error.message }]);
    }
  }

  // Returns what is new of it.
  #takePortion(seat: Seat, changes: readonly Change[], counts: Map<number, number>): readonly Change[] {
    const { person, mayWrite = true, clients } = seat, history = this.#history, refused: Refused[] = [];
    const theirs = changes.filter((change) => {
      const isTheirs = Number.isSafeInteger(change.client) && change.client > 0 && this.#mayUse(seat, change.client);
      const reason = !mayWrite ? 'They may only read' : !isTheirs ? 'It is made with the number of somebody else'
        : isTooMuch(change, history) ? 'It keeps everybody waiting, and should have been several changes'
        : !this.#hasRoom(person, costOf(change)) ? 'It is more than one person may bring in' : undefined;
      if (reason) refused.push({ change, reason });
      return !reason;
    });
    const before = new Map(theirs.map(({ client }) => [client, history.known(client)])), used = [...before.keys()], remembered = this.#rememberedFor(used);
    const isNew = new Set(used.filter((client) => this.#people.of(client) === undefined));
    for (const client of isNew) this.#people.add(client, person); // whoever judges it may ask
    refused.push(...this.#editor.merge(theirs));
    // The editor may have begun again with another history, if something was wrong with one.
    const taken = used.flatMap((client) => this.#history.by(client, before.get(client)!, Infinity));
    for (const change of taken) this.#bring(person, costOf(change));
    this.#bring(person, Math.max(0, this.#rememberedFor(used) - remembered));
    for (const client of used) {
      const count = this.#history.known(client);
      if (count) clients.add(client);
      else if (isNew.has(client)) this.#people.remove(client);
      counts.set(client, count);           // also if it was here before: they were not told in time
    }
    if (refused.length) this.#refuse(seat, refused);
    return taken;
  }

  #refuse(seat: Seat, refused: readonly Refused[]): void {
    this.#say(seat, { refused: refused.slice(0, 10).map(({ change: { client, seq }, reason }) => [Number(client) || 0, Number(seq) || 0, reason]) });
    if ((seat.refused += refused.length) > MOST_REFUSED) this.#close(seat);
    this.#options.refused?.(seat.person, refused);
  }

  #rememberedFor(clients: readonly number[]): number {
    return clients.reduce((sum, client) => sum + REMEMBERED * this.#history.rememberedFor(client), 0);
  }

  #hasRoom(person: string, size: number): boolean {
    return (this.#brought.get(person) ?? 0) + size <= (this.#options.limits?.inAll ?? LIMITS.inAll);
  }

  #bring(person: string, size: number): void {
    this.#brought.set(person, (this.#brought.get(person) ?? 0) + size);
  }

  // What the server itself has done. It says that it builds on all there is here, so it cannot go out before that.
  #takeOwn(): void {
    if (!this.#taking.size) this.#batch.push(...this.#ownNews());
    this.#pulse.ask();
  }

  #ownNews(): Batch[] {
    const count = this.#history.known(SERVER), changes = this.#history.by(SERVER, this.#own, Infinity);
    this.#own = count;
    return changes.length ? [{ counts: new Map([[SERVER, count]]), changes: [encodeChanges(changes)] }] : [];
  }

  // Stores what has come, and then tells everybody.
  async #flush(): Promise<void> {
    const batch = this.#batch, signs = this.#signs, claimed = this.#claimed;
    this.#batch = [];
    this.#signs = new Set();
    this.#claimed = [];
    const news = batch.filter(({ changes }) => changes.length), counts = new Map(news.flatMap(({ counts }) => [...counts]));
    // Everyone who writes next would have to name all of these. So the server says it once for all.
    if (counts.size > 2 && !this.#taking.size) {
      this.#editor.acknowledge();
      for (const own of this.#ownNews()) {
        news.push(own);
        for (const [client, count] of own.counts) counts.set(client, count);
      }
    }
    const people = this.#people.list([...counts.keys()].filter((client) => !this.#stored.has(client)));
    const before = [...this.#seats].some((seat) => this.#isBusy(seat)) ? Object.fromEntries(this.#stored) : undefined;
    if (news.length || claimed.length) {
      const time = Date.now(), owners = claimed.length ? this.#people.list(new Set([...claimed, ...people.flatMap(([, ...clients]) => clients)])) : people;
      await this.#journal.append({ time, ...(owners.length && { people: owners }) }, { changes: news.flatMap(({ changes }) => changes) });
      this.#records++;
      if (this.#stored.size > 1 && this.#moments.isDue(time)) this.#moments.add(this.#time, this.#stored);
      this.#time = time;
      for (const [client, count] of counts) if (count) this.#count(client, count);
      if (this.#records > TOO_MANY_RECORDS) await this.#rewrite();
    }
    // Those who had no part in it all get the same.
    const involved = new Set<Seat | undefined>([...signs, ...batch.map(({ seat }) => seat)]);
    const same = this.#newsFor(undefined, batch, news, people, signs);
    for (const seat of this.#seats) {
      if (!seat.isIn) continue;
      if (before && this.#isBusy(seat)) seat.since ??= before;
      const message = seat.since ? undefined : involved.has(seat) ? this.#newsFor(seat, batch, news, people, signs) : same;
      if (message) this.#send(seat, message);
    }
  }

  // What somebody did not do themselves, and how much of what they did is stored.
  #newsFor(
    seat: Seat | undefined, batch: readonly Batch[], news: readonly Batch[], people: Owners, showing: ReadonlySet<Seat>,
  ): Uint8Array | undefined {
    const own = new Set(seat && batch.filter((one) => one.seat === seat).flatMap(({ counts }) => [...counts.keys()]));
    const stored = [...own].map((client) => [client, this.#stored.get(client) ?? 0] as const);
    const changes = news.filter((one) => !seat || one.seat !== seat).flatMap(({ changes }) => changes);
    const signs = [...showing].flatMap((one) => (one === seat ? [] : one.sign ?? []));
    if (!stored.length && !changes.length && !signs.length) return undefined;
    const head: FromRoom = {
      ...(stored.length && { stored }), ...(changes.length && people.length && { people }), ...(signs.length && { signs }),
    };
    return pack(head, { changes });
  }

  #send(seat: Seat, message: Uint8Array): void {
    seat.told = performance.now();
    try {
      seat.connection.send(message);
    } catch {
      this.#close(seat);
    }
  }

  #isBusy({ connection }: Seat): boolean {
    try { return connection.isBusy === true; } catch { return true; }
  }

  #say(seat: Seat, head: FromRoom, blobs?: Blobs): void {
    this.#send(seat, pack(head, blobs));
  }

  #tellAll(head: FromRoom): void {
    for (const seat of this.#seats) if (seat.isIn) this.#say(seat, head);
  }

  #count(client: number, count: number): void {
    this.#stored.set(client, Math.max(count, this.#stored.get(client) ?? 0));
  }

  // Every second: who can be told more now, who has gone without saying so, and who might think that of us.
  #look(): void {
    const now = performance.now();
    this.#allowances.forget(now);
    for (const seat of [...this.#seats]) {
      if (now - seat.heard > SILENCE) this.#close(seat);
      else if (seat.since && !this.#isBusy(seat)) {
        const { since } = seat, { changes, people } = this.#since(since);
        seat.since = undefined;
        const stored = [...seat.clients].map((client) => [client, this.#stored.get(client) ?? 0] as const);
        this.#say(seat, { stored, people, signs: this.#allSigns }, { changes });
      } else if (now - seat.told > ALIVE) this.#say(seat, {});
    }
  }
}

// What a change takes of the memory at most, whatever is in it (test/room.memory.ts). Of letters that are typed one behind the
// other only the first is a change by itself. Whatever is moved in a list gets another place, each for itself.
const costOf = ({ ops, typed = '', heard = [] }: Change): number =>
  1500 + sizeOf(ops) + 50 * typed.length + 150 * heard.length + ops.reduce((sum, op) => sum + ('move' in op ? 700 * opLength(op) : 0), 0);
