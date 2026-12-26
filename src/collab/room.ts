// Where the people who edit a document meet: the side of the server, though it runs anywhere. It takes their changes, refuses
// what everybody would refuse, stores the rest and tells the others. It keeps a copy of the document of its own to do so.
//
//   const room = await Room.open({ storage, original: () => bytes, open: readDocx, save: writeDocx, edit: editDocument });
//   room.join(connection, { person: 'ann' });          // whom the application has let in
//   room.editor.apply(…);                              // the server can edit as well
//
// What is promised: nothing is told to anybody, not even to whoever made it that it is safe, before it is stored. So if the
// server stops at any moment, nobody has anything of anybody else that is not in the storage, and everybody still has what
// they were not told of. There may only be one room for a document at a time.
import type { Change, Version } from '../core/edit/change.ts';
import type { Refused } from '../core/edit/check.ts';
import type { Editor } from '../core/edit/editor.ts';
import { decodeChanges, encodeChanges } from '../core/edit/binary/index.ts';
import type { History } from '../core/edit/history.ts';
import { isSign, type Person, type Sign } from '../core/edit/presence.ts';
import { Pulse } from '../core/edit/pulse.ts';
import { newClient } from '../core/edit/replica.ts';
import { countOf } from '../core/edit/typing.ts';
import { remember, type Moment } from '../core/edit/versions.ts';
import type { Connection } from './connection.ts';
import { editorOf, People, SERVER, type Documents, type Owners } from './documents.ts';
import { Journal, type Former } from './journal.ts';
import { Allowances, LIMITS, type Limits } from './limits.ts';
import { pack, unpack, type Blobs, type Message } from './message.ts';
import type { Storage } from './storage.ts';

export interface RoomOptions<D> extends Documents<D> {
  readonly storage: Storage;               // of this document
  readonly original?: () => Uint8Array | Promise<Uint8Array>; // the document, if the storage has none yet
  readonly save: (document: D) => Uint8Array | Promise<Uint8Array>; // so that `open` makes the same of it again
  readonly every?: number;                 // milliseconds between two messages to everybody. Default 50
  readonly limits?: Partial<Limits>;       // of what one person may send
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

// The words of messages. Bytes with them are `changes`, and for somebody who begins the `base` they were made to. If that is
// because the history was begun anew, there are the epochs since the one they have: `changes.0`, `base.1`, `changes.1`…
export interface ToRoom {
  readonly hello?: { readonly epoch?: number; readonly version: Version }; // what they have
  readonly sign?: Sign;
}
export interface FromRoom {
  readonly welcome?: { readonly epoch: number; readonly person: string; readonly mayWrite: boolean; readonly former?: readonly FormerEpoch[] };
  readonly stored?: Counts;                // how many of their own changes are safe
  readonly people?: Owners;
  readonly signs?: readonly Sign[];
  readonly refused?: readonly (readonly [client: number, seq: number, reason: string])[];
  readonly wait?: number;                  // milliseconds: this was too much at once, send it again then
}
export interface FormerEpoch {
  readonly epoch: number;
  readonly people: Owners;
}
export type Counts = readonly (readonly [client: number, count: number])[];

interface Seat extends Guest {
  readonly connection: Connection;
  readonly clients: Set<number>;           // whose changes they send
  isIn: boolean;                           // they have said what they have, and got the rest
  isExpected: boolean;                     // they have not said it yet
  heard: number;                           // when something last came from them, and when something was sent
  told: number;
  refused: number;                         // how many of their changes
  sign?: Sign;
  since?: Version | undefined;             // what they have got, if they are too slow for all that happens
}
// What waits to be stored, by whom it came.
interface Batch {
  readonly seat?: Seat;
  readonly clients: readonly number[];
  readonly changes: Uint8Array;
}

const DAY = 86_400_000, SILENCE = 45_000, ALIVE = 15_000, MANY_RECORDS = 500, TOO_MANY_RECORDS = 20_000, MOST_REFUSED = 20;
const LETTER = 100;                        // bytes that a change counts at least, for a thousand letters are a few bytes and a lot to do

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
  #batch: Batch[] = [];
  #own = 0;                                // how many changes of the server itself are stored or in the batch
  #signs = new Set<Seat>();                // who has a new one
  #records = 0;
  #moments: Moment[] = [];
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
      journal ??= await Journal.create(storage, newClient(), await original!());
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
    return this.#moments;
  }

  async name(name: string): Promise<void> {
    await this.#pulse.settle();
    const time = Date.now();
    await this.#journal.append({ time, name }, {});
    this.#note(time, name);
  }

  // ---- opening and closing ----

  async #load(): Promise<void> {
    const document = await this.#options.open(await this.#journal.base()), entries = await this.#journal.entries();
    this.#people = new People();
    this.#stored = new Map([[this.#journal.epoch, 1]]); // which the epoch counts as, in every version
    this.#moments = [];
    this.#records = entries.length;
    const changes: Change[] = [];
    for (const { head, parts } of entries) {
      const { time, name, people = [], moments } = head as unknown as RecordHead;
      if (moments) this.#moments = [...moments];
      this.#people.addAll(people);
      if (name === undefined) this.#note(time);
      for (const change of parts('changes').flatMap(decodeChanges)) {
        changes.push(change);
        this.#count(change.client, change.seq + countOf(change) - 1);
      }
      if (name === undefined) this.#time = time;
      else this.#note(time, name);
    }
    this.#editor = editorOf<D, unknown>(this.#options, document, {
      epoch: this.#journal.epoch, people: this.#people, changes, client: SERVER, waits: false,
    });
    this.#own = this.#stored.get(SERVER) ?? 0;
    this.#editor.on(({ origin }) => { if (origin !== 'remote') this.#takeOwn(); });
    if (this.#records > MANY_RECORDS) await this.#rewrite();
    this.#state = 'open';
  }

  // What is stored, as one record, which is read ten times as fast and is a tenth as long.
  async #rewrite(): Promise<void> {
    const { time, people, moments }: RecordHead = { time: this.#time, people: this.#people.list(this.#stored.keys()), moments: this.#moments };
    await this.#journal.rewrite({ time, people, moments }, { changes: this.#since({}).changes });
    this.#records = 1;
  }

  // Nobody can come in any more, and what has come is stored.
  async close(): Promise<void> {
    if (this.#state === 'closed') return;
    this.#state = 'busy';
    try {
      await this.#pulse.settle();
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
    for (const { connection } of [...this.#seats]) connection.close();
    this.#seats.clear();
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
      await this.#pulse.settle();
      let base: Uint8Array;
      try {
        base = await this.#options.save(this.document);
      } catch (error) {
        this.#state = 'open'; // nothing has happened yet
        throw error;
      }
      const now = Date.now(), { keepFor = 30 * DAY } = this.#options;
      const former: Former[] = [{ epoch: this.#journal.epoch, until: now }, ...this.#journal.former.filter(({ until }) => now - until < keepFor)];
      for (const { connection } of [...this.#seats]) connection.close(); // they will be back
      this.#seats.clear();
      await this.#journal.begin(newClient(), base, undefined, former);
      await this.#load();
    } catch (error) {
      if (this.#state === 'busy') this.#stop(error);
      throw error;
    }
  }

  // ---- people ----

  // Lets somebody in. Who that is, and whether they may, is for the application to find out before.
  join(connection: Connection, guest: Guest): void {
    if (this.#state !== 'open') return connection.close();
    const now = performance.now();
    const seat: Seat = { ...guest, connection, clients: new Set(), isIn: false, isExpected: true, heard: now, told: now, refused: 0 };
    this.#seats.add(seat);
    connection.onmessage = (message) => {
      if (this.#state !== 'open' || !this.#seats.has(seat)) return;
      this.#receive(seat, message).catch(() => connection.close()); // it is damaged, or no message at all
    };
    connection.onclose = () => this.#leave(seat);
  }

  #leave(seat: Seat): void {
    if (!this.#seats.delete(seat)) return;
    const { sign } = seat;
    this.#signs.delete(seat);
    if (sign) this.#tellAll({ signs: [{ client: sign.client, time: sign.time + 0.5 }] });
    if (!this.#seats.size && [...this.#stored.values()].reduce((sum, count) => sum + count, 0) > (this.#options.longest ?? 500_000)) {
      this.shorten().catch(() => {}); // `closed` tells
    }
  }

  async #receive(seat: Seat, message: Uint8Array): Promise<void> {
    seat.heard = performance.now();
    if (message.length > (this.#options.limits?.message ?? LIMITS.message)) return seat.connection.close();
    const wait = this.#allowances.take(seat.person, message.length);
    if (wait) return this.#say(seat, { wait });
    const { head, parts } = unpack(message), { hello, sign } = head as ToRoom, changes = parts('changes').flatMap(decodeChanges);
    if (hello && seat.isExpected) {
      seat.isExpected = false;
      await this.#welcome(seat, hello);
    }
    if (!seat.isIn) return;
    if (changes.length) {
      const wait = this.#allowances.take(seat.person, LETTER * changes.reduce((sum, change) => sum + countOf(change), 0));
      if (wait) return this.#say(seat, { wait });
      this.#take(seat, changes);
    }
    if (isSign(sign) && message.length < 10_000 && this.#mayUse(seat, sign.client)) {
      seat.sign = seat.who && sign.who ? { ...sign, who: seat.who } : sign;
      this.#signs.add(seat);
      this.#pulse.ask();
    }
  }

  #mayUse({ person }: Seat, client: number): boolean {
    return client !== SERVER && client !== this.#journal.epoch && [undefined, person].includes(this.#people.of(client));
  }

  // What somebody lacks who has just come. Whoever still has a former epoch gets what was done in that and those after it, to
  // bring over what they did themselves (carry.ts).
  async #welcome(seat: Seat, { epoch, version = {} }: NonNullable<ToRoom['hello']>): Promise<void> {
    if (!Object.values(version).every(Number.isSafeInteger)) return seat.connection.close();
    const { person, mayWrite = true } = seat, now = this.#journal.epoch, blobs = new Map<string, readonly Uint8Array[]>();
    const former: FormerEpoch[] = [];
    let stored: Counts = [];
    if (epoch !== now) {
      blobs.set('base', [await this.#journal.base()]);
      const all = this.#journal.former, first = all.findIndex((one) => one.epoch === epoch); // the last one is the first there
      for (let i = first; i >= 0; i--) {
        const { epoch } = all[i]!, entries = await this.#journal.entries(epoch);
        if (i < first) blobs.set(`base.${former.length}`, [await this.#journal.base(epoch)]);
        blobs.set(`changes.${former.length}`, entries.flatMap(({ parts }) => parts('changes')));
        former.push({ epoch, people: entries.flatMap(({ head }) => (head as unknown as RecordHead).people ?? []) });
      }
      if (this.#state !== 'open' || this.#journal.epoch !== now) return;
    } else {
      const known = Object.entries(version).map(([client, count]) => ({ client: Number(client), count, own: this.#stored.get(Number(client)) ?? 0 }));
      stored = known.filter(({ own, count }) => own < count).map(({ client, own }) => [client, own]);
    }
    const { changes, people } = this.#since(epoch === now ? version : {});
    const signs = this.#allSigns;
    seat.isIn = true;
    const welcome = { epoch: now, person, mayWrite, ...(former.length && { former }) };
    this.#say(seat, { welcome, stored, people, signs }, { ...Object.fromEntries(blobs), changes });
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

  #take(seat: Seat, changes: readonly Change[]): void {
    const { person, mayWrite = true, clients } = seat, history = this.#history, refused: Refused[] = [];
    const theirs = changes.filter((change) => {
      const isTheirs = mayWrite && Number.isSafeInteger(change.client) && change.client > 0 && this.#mayUse(seat, change.client);
      if (!isTheirs) refused.push({ change, reason: mayWrite ? 'It is made with the number of somebody else' : 'They may only read' });
      return isTheirs;
    });
    const before = new Map(theirs.map(({ client }) => [client, history.known(client)])), used = [...before.keys()];
    const isNew = new Set(used.filter((client) => this.#people.of(client) === undefined));
    for (const client of isNew) this.#people.add(client, person); // whoever judges it may ask
    refused.push(...this.#editor.merge(theirs));
    // The editor may have begun again with another history, if something was wrong with one.
    const taken = used.flatMap((client) => this.#history.by(client, before.get(client)!, Infinity));
    for (const client of used) {
      if (this.#history.known(client)) clients.add(client);
      else if (isNew.has(client)) this.#people.remove(client);
    }
    if (refused.length) {
      this.#options.refused?.(person, refused);
      this.#say(seat, { refused: refused.slice(0, 10).map(({ change: { client, seq }, reason }) => [client, seq, reason]) });
      if ((seat.refused += refused.length) > MOST_REFUSED) seat.connection.close();
    }
    // Something may come twice, because it was not told in time that it is there.
    this.#batch.push({ seat, clients: used, changes: taken.length ? encodeChanges(taken) : NOTHING });
    this.#pulse.ask();
  }

  // What the server itself has done.
  #takeOwn(): void {
    const changes = this.#history.by(SERVER, this.#own, Infinity);
    this.#own = this.#history.known(SERVER);
    if (changes.length) this.#batch.push({ clients: [SERVER], changes: encodeChanges(changes) });
    this.#pulse.ask();
  }

  // Stores what has come, and then tells everybody.
  async #flush(): Promise<void> {
    const batch = this.#batch, signs = this.#signs;
    this.#batch = [];
    this.#signs = new Set();
    const news = batch.filter(({ changes }) => changes.length), makers = new Set(news.flatMap(({ clients }) => clients));
    // Everyone who writes next would have to name all of these. So the server says it once for all.
    if (makers.size > 2) news.push({ clients: [SERVER], changes: encodeChanges([this.#editor.acknowledge()]) });
    this.#own = this.#history.known(SERVER);
    const people = this.#people.list([...makers].filter((client) => !this.#stored.has(client)));
    const counts = new Map([...makers, SERVER].map((client) => [client, this.#history.known(client)]));
    const before = [...this.#seats].some(({ connection }) => connection.isBusy) ? Object.fromEntries(this.#stored) : undefined;
    if (news.length) {
      const time = Date.now();
      await this.#journal.append({ time, ...(people.length && { people }) }, { changes: news.map(({ changes }) => changes) });
      this.#records++;
      this.#note(time);
      this.#time = time;
      for (const [client, count] of counts) if (count) this.#count(client, count);
      if (this.#records > TOO_MANY_RECORDS) await this.#rewrite();
    }
    // Those who had no part in it all get the same.
    const involved = new Set<Seat | undefined>([...signs, ...batch.map(({ seat }) => seat)]);
    const same = this.#newsFor(undefined, batch, news, people, signs);
    for (const seat of this.#seats) {
      if (!seat.isIn) continue;
      if (before && seat.connection.isBusy) seat.since ??= before;
      const message = seat.since ? undefined : involved.has(seat) ? this.#newsFor(seat, batch, news, people, signs) : same;
      if (message) this.#send(seat, message);
    }
  }

  // What somebody did not do themselves, and how much of what they did is stored.
  #newsFor(
    seat: Seat | undefined, batch: readonly Batch[], news: readonly Batch[], people: Owners, showing: ReadonlySet<Seat>,
  ): Uint8Array | undefined {
    const own = new Set(seat && batch.filter((one) => one.seat === seat).flatMap(({ clients }) => clients));
    const stored = [...own].map((client) => [client, this.#stored.get(client) ?? 0] as const);
    const changes = news.filter((one) => !seat || one.seat !== seat).map(({ changes }) => changes);
    const signs = [...showing].flatMap((one) => (one === seat ? [] : one.sign ?? []));
    if (!stored.length && !changes.length && !signs.length) return undefined;
    const head: FromRoom = {
      ...(stored.length && { stored }), ...(changes.length && people.length && { people }), ...(signs.length && { signs }),
    };
    return pack(head, { changes });
  }

  #send(seat: Seat, message: Uint8Array): void {
    seat.told = performance.now();
    seat.connection.send(message);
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

  // Before something is added, if the last time that a version was remembered is a while ago; and whenever one gets a name.
  #note(time: number, name?: string): void {
    const last = this.#moments.at(-1);
    if (name === undefined && (this.#stored.size < 2 || (last && time - last.time < 600_000))) return;
    const version = Object.fromEntries(this.#stored);
    this.#moments = remember(this.#moments, name === undefined ? { time: this.#time, version } : { time, version, name }, 0);
  }

  // Every second: who can be told more now, who has gone without saying so, and who might think that of us.
  #look(): void {
    const now = performance.now();
    this.#allowances.forget(now);
    for (const seat of [...this.#seats]) {
      if (now - seat.heard > SILENCE) seat.connection.close();
      else if (seat.since && !seat.connection.isBusy) {
        const { since } = seat, { changes, people } = this.#since(since);
        seat.since = undefined;
        const stored = [...seat.clients].map((client) => [client, this.#stored.get(client) ?? 0] as const);
        this.#say(seat, { stored, people, signs: this.#allSigns }, { changes });
      } else if (now - seat.told > ALIVE) this.#say(seat, {});
    }
  }
}

const NOTHING = new Uint8Array();

interface RecordHead {
  readonly time: number;
  readonly people?: Owners;
  readonly name?: string;                  // of the version at that time. There are no changes with it
  readonly moments?: readonly Moment[];    // of a record that takes the place of many
}
