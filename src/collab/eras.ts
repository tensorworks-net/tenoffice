// What is behind a document: from the beginning of an epoch to its end, everything that was done and who did it.
import { decodeChanges } from '../core/edit/binary/index.ts';
import type { Change, Version } from '../core/edit/change.ts';
import type { Copy } from '../core/edit/editor.ts';
import { newClient } from '../core/edit/replica.ts';
import { countOf } from '../core/edit/typing.ts';
import type { Moment } from '../core/edit/versions.ts';
import { editorOf, People, unpackDocument, type Documents, type Owners } from './documents.ts';
import type { Message } from './message.ts';
import { Moments, type Mark } from './moments.ts';

// For `compare(era.at(yesterday), era.at())`, and to look at any version of it.
export interface Era<D> {
  readonly epoch: number;
  at(version?: Version): Copy<D>;          // without a version: at its end, or now
  personOf(client: number): string | undefined;
}
export interface StoredEra<D> extends Era<D> {
  readonly moments: readonly Moment[];
}

export interface RecordHead {
  readonly time: number;
  readonly people?: Owners;
  readonly name?: string;                  // of the version at that time. There are no changes with it
  readonly moments?: readonly Mark[];      // of a record that takes the place of many
}

export interface Log {
  readonly people: People;
  readonly changes: readonly Change[];
  readonly stored: Map<number, number>;    // how many of each
  readonly moments: Moments;
  readonly time: number;                   // of the last record
}

export function readLog(epoch: number, entries: readonly Message[]): Log {
  const people = new People(), changes: Change[] = [], stored = new Map([[epoch, 1]]); // which it counts as, in every version
  let moments = new Moments(), last = 0;
  for (const { head, parts } of entries) {
    const { time, name, people: owners = [], moments: marks } = head as unknown as RecordHead;
    people.addAll(owners);
    if (marks) moments = new Moments(marks);
    else if (name !== undefined) moments.add(time, stored, name);
    else if (stored.size > 1 && moments.isDue(time)) moments.add(last, stored);
    for (const change of parts('changes').flatMap(decodeChanges)) {
      changes.push(change);
      stored.set(change.client, Math.max(change.seq + countOf(change) - 1, stored.get(change.client) ?? 0));
    }
    if (name === undefined) last = time;
  }
  return { people, changes, stored, moments, time: last };
}

// Which moments there were. When an epoch is over all of it is in one record, which says so at once.
export function marksIn(epoch: number, entries: readonly Message[]): readonly Mark[] {
  const { moments } = (entries.length === 1 ? entries[0]!.head : {}) as Partial<RecordHead>;
  return moments ?? readLog(epoch, entries).moments.marks;
}

export async function eraOf<D>(documents: Documents<D>, epoch: number, base: Uint8Array, entries: readonly Message[]): Promise<StoredEra<D>> {
  const { people, changes, moments } = readLog(epoch, entries), document = await unpackDocument(documents, base);
  const editor = editorOf(documents, document, { epoch, client: newClient(), people, changes });
  return { epoch, moments: moments.all, at: (version) => editor.at(version), personOf: (client) => people.of(client) };
}
