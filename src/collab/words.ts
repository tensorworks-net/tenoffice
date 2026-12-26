// What a room and a link say to each other, and what is no part of that. Either end may be a stranger, a program with a fault,
// or this library as it was yesterday or will be tomorrow, so all of it is looked at before any of it is believed.
import { OPERATIONS, type Version } from '../core/edit/change.ts';
import type { Sign } from '../core/edit/presence.ts';
import { entryOf, isPlainObject } from '../core/entries.ts';
import type { Owners } from './documents.ts';
import type { Mark } from './moments.ts';

// The version of these messages. To be raised when one of them means something else, or when either end needs what an earlier
// version does not say.
export const PROTOCOL = 1;

// What somebody understands: the messages, the operations, and what the application says of its own (`Documents.version`). Two
// who differ in any of them could come to different documents, so they do not talk. Whoever has the lower one loads the page
// again. That is found out by `hello` and `differs`, which have to stay as they are for ever.
export type Speaks = readonly [protocol: number, operations: number, application: number];
export const speaks = ({ version = 0 }: { readonly version?: number }): Speaks => [PROTOCOL, OPERATIONS, version];
// Below zero if the first is behind the other, above if it is ahead, and 0 if they are the same.
export const difference = (one: Speaks, other: Speaks): number => one.map((version, i) => version - other[i]!).find((by) => by) ?? 0;

// Bytes with these are `changes`, and for somebody who begins the `base` they were made to. If that is because the history was
// begun anew, there are the epochs since the one they have: `changes.0`, `base.1`, `changes.1`…
export interface ToRoom {
  readonly hello?: Hello;
  readonly sign?: Sign;
  readonly ask?: { readonly id: number; readonly epoch?: number }; // for everything of an epoch, or which moments there were
}
interface Hello {
  readonly speaks: Speaks;
  readonly epoch?: number;                 // what they have
  readonly version: Version;
  readonly all?: boolean;                  // it does not go with what the room said: they need everything once more
}

export interface FromRoom {
  readonly differs?: Speaks;               // what the room speaks, and the last thing it says
  readonly welcome?: {
    readonly speaks: Speaks; readonly epoch: number; readonly person: string; readonly mayWrite: boolean; readonly former?: readonly FormerEpoch[],
  };
  // How many of somebody's own changes are safe: only this says so. With `welcome` it is about the epoch that they named, and
  // others are among them if the room has fewer than they do.
  readonly stored?: Counts;
  readonly people?: Owners;
  readonly signs?: readonly Sign[];
  readonly refused?: readonly (readonly [client: number, seq: number, reason: string])[];
  readonly wait?: number;                  // milliseconds: this was too much at once, send it again then
  readonly answer?: { readonly id: number; readonly eras?: readonly Era[]; readonly people?: Owners }; // to what was asked. Neither: it is gone
}
export interface FormerEpoch {
  readonly epoch: number;
  readonly people: Owners;
}
export interface Era {
  readonly epoch: number;
  readonly marks: readonly Mark[];
}
export type Counts = readonly (readonly [client: number, count: number])[];

// ---- whether it is that ----

type Test = (value: unknown) => boolean;
const isCount: Test = (value) => Number.isSafeInteger(value) && (value as number) >= 0;
const isTime: Test = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isString: Test = (value) => typeof value === 'string';
const isMaybe = (test: Test): Test => (value) => value === undefined || test(value);
const isListOf = (test: Test): Test => (value) => Array.isArray(value) && value.every(test);
const isTuple = (...tests: readonly Test[]): Test => (value) => Array.isArray(value) && value.length === tests.length && tests.every((test, i) => test(value[i]));
const isShape = (shape: Readonly<Record<string, Test>>): Test => (value) =>
  isPlainObject(value) && Object.entries(shape).every(([key, test]) => test(entryOf(value as Record<string, unknown>, key)));

const isSpeaks = isTuple(isCount, isCount, isCount), isCounts = isListOf(isTuple(isCount, isCount));
const isVersion: Test = (value) => isPlainObject(value) && Object.entries(value).every(([client, count]) => isCount(Number(client)) && isCount(count));
const isOwners = isListOf((value) => Array.isArray(value) && isString(value[0]) && value.slice(1).every(isCount));
const isMarks = isListOf(isShape({ time: isTime, news: isCounts, name: isMaybe(isString) }));

// Signs are looked at by whoever shows them.
const TO_ROOM: Test = isShape({
  hello: isMaybe(isShape({ speaks: isMaybe(isSpeaks), epoch: isMaybe(isCount), version: isVersion, all: isMaybe((value) => value === true) })),
  ask: isMaybe(isShape({ id: isCount, epoch: isMaybe(isCount) })),
});
const FROM_ROOM: Test = isShape({
  differs: isMaybe(isSpeaks),
  welcome: isMaybe(isShape({
    speaks: isSpeaks, epoch: isCount, person: isString, mayWrite: (value) => typeof value === 'boolean',
    former: isMaybe(isListOf(isShape({ epoch: isCount, people: isOwners }))),
  })),
  stored: isMaybe(isCounts), people: isMaybe(isOwners), signs: isMaybe(Array.isArray),
  refused: isMaybe(isListOf(isTuple(isCount, isCount, isString))), wait: isMaybe(isTime),
  answer: isMaybe(isShape({ id: isCount, eras: isMaybe(isListOf(isShape({ epoch: isCount, marks: isMarks }))), people: isMaybe(isOwners) })),
});

export const fromGuest = (head: object): ToRoom => (TO_ROOM(head) ? head : fail());
export const fromRoom = (head: object): FromRoom => (FROM_ROOM(head) ? head : fail());
const fail = (): never => {
  throw new TypeError('This makes no sense');
};
