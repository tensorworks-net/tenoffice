// The storage of a browser holds a seat for each page that has the document open, and for each that was closed before the room
// had everything. In it is a journal, and next to that what one can undo.
import { decodeChanges } from '../core/edit/binary/index.ts';
import type { Change } from '../core/edit/change.ts';
import { countOf } from '../core/edit/typing.ts';
import { People, type Owners } from './documents.ts';
import type { Journal } from './journal.ts';
import type { Storage } from './storage.ts';
import type { Counts } from './words.ts';

export interface Seat {
  readonly prefix: string;
  readonly release: () => void;
}

export async function claimSeat(storage: Storage, number: number): Promise<Seat | undefined> {
  let release = await storage.claim(`seat.${number}`);
  return release && { prefix: `${number}.`, release: () => { release?.(); release = undefined; } }; // once: then it may be somebody else's
}

export const usedSeats = async (storage: Storage): Promise<number[]> =>
  [...new Set((await storage.names()).flatMap((name) => /^(\d+)\./.exec(name)?.[1] ?? []))].map(Number).sort((a, b) => a - b);

// One that somebody has left, with what is there, or a new one.
export async function takeSeat(storage: Storage): Promise<Seat> {
  for (const number of await usedSeats(storage)) {
    const seat = await claimSeat(storage, number);
    if (seat) return seat;
  }
  return newSeat(storage);
}

// One where there is nothing. That is looked at when nobody else can have it any more.
export async function newSeat(storage: Storage): Promise<Seat> {
  for (let number = 1; ; number++) {
    const seat = await claimSeat(storage, number);
    if (seat && !(await usedSeats(storage)).includes(number)) return seat;
    seat?.release();
  }
}

export async function emptySeat(storage: Storage, prefix: string): Promise<void> {
  const names = (await storage.names()).filter((name) => name.startsWith(prefix));
  // The head first, or there would be one of something that is not there.
  for (const name of names.sort((a, b) => Number(b.endsWith('head')) - Number(a.endsWith('head')))) await storage.remove(name);
}

// ---- what is in it ----

export interface JournalHead {
  readonly me: string;
  readonly own: readonly number[];
  readonly people?: Owners;
  readonly stored?: Counts;
}

export async function readSeat(journal: Journal) {
  const people = new People(), changes: Change[] = [], stored = new Map<number, number>(), counts = new Map<number, number>();
  const entries = await journal.entries();
  let me = '', own: readonly number[] = [];
  for (const { head, parts } of entries) {
    const entry = head as unknown as JournalHead;
    ({ me, own } = entry);
    people.addAll(entry.people ?? []);
    for (const [client, count] of entry.stored ?? []) stored.set(client, count);
    for (const change of parts('changes').flatMap(decodeChanges)) {
      changes.push(change);
      counts.set(change.client, Math.max(lastOf(change), counts.get(change.client) ?? 0));
    }
  }
  const unsent = own.some((client) => (counts.get(client) ?? 0) > (stored.get(client) ?? 0));
  return { me, own, people, changes, stored, unsent, records: entries.length };
}

export const lastOf = (change: Change): number => change.seq + countOf(change) - 1;
