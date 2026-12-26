// What a replica remembers of what people did to properties and sequences: who did it, in what order it counts, and what
// of it is in force.
import { entryOf, setEntry } from '../entries.ts';
import { equal } from '../equal.ts';
import type { ChangeOp, ObjectId } from './change.ts';
import type { Elements, Formatting, Piece as Look } from './elements.ts';
import { isLater as isLaterChange, wasOff, type Applied } from './history.ts';
import { BASE, Sequence, type Id, type Moved, type Run } from './sequence.ts';

// Somewhere a value is: the document, or what is kept of a hidden or overruled part of it.
export interface Holder {
  value: unknown;
}

// A value that competes with others for the same place.
export interface Entry extends Holder {
  readonly id: Id;             // of the operation
  readonly by?: Applied;       // absent: how the document began
}
export interface Register {
  readonly entries: Entry[];   // the latest at the end
  current: Entry;              // the one in force. Its value is in the document
}

type Formats = ReadonlyMap<string, readonly Entry[]>; // of characters; keys of paragraph properties begin with ¶

export interface RunState {
  readonly deletedBy?: readonly Applied[];
  readonly formats?: Formats;
  readonly unshown?: readonly string[];  // keys of formats that the document does not show yet
  readonly slots?: readonly Entry[];     // where an element of a list has been moved to; the values are runs
  readonly element?: ItemRun;            // of such a slot: the element it is for
  readonly isPlace?: true;               // in a text: a stretch has been moved to here, and nobody ever sees it itself
}
export type ItemRun = Run<RunState>;

export interface Mark {
  readonly by: Applied;
  readonly id: Id;
  readonly op: FormatOp;
}

// What was formatted in one order, as it came. A document that a thousand people have worked on has thousands of these, and nobody
// is asked about all of them at each letter: whoever knew of something once always does.
export class Marks {
  readonly #all: Mark[] = [];
  readonly #known = new Map<number, number>(); // so many of the first ones each client knew

  add(mark: Mark): void {
    this.#all.push(mark);
  }

  // Those of others that a client did not know. `knownTo`: how many changes of another one they did.
  newTo(client: number, knownTo: (other: number) => number): readonly Mark[] {
    const isKnown = ({ by }: Mark): boolean => by.client === client || by.seq <= knownTo(by.client);
    let first = this.#known.get(client) ?? 0;
    while (first < this.#all.length && isKnown(this.#all[first]!)) first++;
    if (first) this.#known.set(client, first);
    return first < this.#all.length ? this.#all.slice(first).filter((mark) => !isKnown(mark)) : NO_MARKS;
  }
}
const NO_MARKS: readonly Mark[] = [];

// A stretch of a text that somebody has moved.
interface Brought extends Moved {
  readonly by: Applied;
}
export function addBrought(all: Brought[], one: Brought): void {
  let at = all.length;
  while (at > 0 && isLater({ id: all[at - 1]!.place, by: all[at - 1]!.by }, { id: one.place, by: one.by })) at--;
  all.splice(at, 0, one);
}
export const PLACE: RunState = { isPlace: true };

// The elements of a list or text, or the rows of a grid.
export interface Order {
  readonly owner: ObjectId;              // the value they are the elements of
  readonly sequence: Sequence<RunState>;
  readonly elements: Elements;
  readonly marks: Marks;                 // what was formatted
  readonly moved: Set<ItemRun>;          // elements whose slot may be another now
  readonly brought: Brought[];           // stretches of a text that were moved, the latest at the end
  isRearranged: boolean;                 // there are others, or others of them are on
  readonly wasAbsent: boolean;           // a list that nobody has put anything in is not there
  insertions: number;                    // that are on
}

export type SetOp = Extract<ChangeOp, { key: string }>;
export type InsertOp = Extract<ChangeOp, { insert: unknown } | { write: unknown } | { add: number }>;
export type SlotOp = Extract<ChangeOp, { move: unknown }>;
export type DeleteOp = Extract<ChangeOp, { delete: unknown }>;
export type FormatOp = Extract<ChangeOp, { format: unknown }>;
export type CellsOp = Extract<ChangeOp, { cells: unknown }>;

// ---- what counts ----

export const START: Id = [BASE, 0];
export const isLater = (a: Pick<Entry, 'id' | 'by'>, b: Pick<Entry, 'id' | 'by'>): boolean =>
  a.by !== undefined && (!b.by || (a.by === b.by ? a.id[1] > b.id[1] : isLaterChange(a.by, b.by)));

export function addEntry(entries: Entry[], entry: Entry): void {
  let at = entries.length;
  while (at > 0 && isLater(entries[at - 1]!, entry)) at--;
  entries.splice(at, 0, entry);
}

export const inForce = (entries: readonly Entry[]): Entry => entries.findLast(({ by }) => !by?.off)!;

// ---- the elements of a sequence ----

// Where there is only so much room, as for the rows of a sheet, the elements go on without end behind it. So there are
// always some to come up when others are deleted, and they are the same for everyone.
export const ENDLESS = 2 ** 40;

export function sequenceOf(value: unknown, { length, limit, blank, split }: Elements): Sequence<RunState> {
  if (limit === undefined) return new Sequence(length(value), split);
  const sequence = new Sequence<RunState>(ENDLESS, split), rest = sequence.split(sequence.previous(undefined)!, limit);
  sequence.setVisible(rest, false);
  rest.value = blank!(rest.length);
  return sequence;
}

// The run of the element that a run in a list shows, which is another one if it has been moved.
export const elementOf = <R extends Run<unknown>>(run: R): R => (run.state as RunState | undefined)?.element as R | undefined ?? run;
// The run where an element belongs, and the one where the document has it, if it does.
export const slotOf = (run: ItemRun): ItemRun => (run.state?.slots ? (inForce(run.state.slots).value as ItemRun) : run);
export const whereShown = (run: ItemRun): ItemRun | undefined =>
  (run.visible ? run : (run.state?.slots?.find(({ value }) => (value as ItemRun).visible)?.value as ItemRun | undefined));

// What becomes of the state of many runs is made once for each state there was. So those that were alike stay so and have one
// for all of them: ten thousand rows, or every other word of a book.
export function byState<T>(become: (state: RunState | undefined) => T): (state: RunState | undefined) => T {
  const known = new Map<RunState | undefined, { readonly it: T }>();
  return (state) => {
    let next = known.get(state);
    if (!next) known.set(state, (next = { it: become(state) }));
    return next.it;
  };
}

// With a format: the states of runs that were in one, and what these looked like before.
export type NextStates = Map<RunState | undefined, { readonly birth: readonly unknown[]; readonly to: RunState }>;

const keysOf = ({ props = {}, paragraph = {} }: FormatOp, look: Look): string[] =>
  [...Object.keys(props), ...(look.paragraph ? Object.keys(paragraph).map((key) => `¶${key}`) : [])];

// What there was before the first format of each property, one after another: the property, and what it was if nobody has said yet.
export const birthOf = (state: RunState | undefined, look: Look, op: FormatOp): readonly unknown[] =>
  keysOf(op, look).flatMap((key) => (state?.formats?.has(key) ? [key] : [key, valueIn(look, key)]));

export function withFormat(state: RunState | undefined, look: Look, { by, id, op }: Mark): RunState {
  const formats = new Map(state?.formats), { props = {}, paragraph = {} } = op, keys = keysOf(op, look);
  for (const key of keys) {
    const entries = [...(formats.get(key) ?? [{ id: START, value: valueIn(look, key) }])];
    addEntry(entries, { id, by, value: valueIn({ props, paragraph }, key) });
    formats.set(key, entries);
  }
  return { ...state, formats, unshown: [...(state?.unshown ?? []), ...keys] };
}

// What somebody writes in the middle of something formatted, looking the same: they have not said that it should look like that, it
// just does there. So it goes the way of what is around it when the formatting is undone. `left` and `right` are the neighbors.
export function lookAround(left: RunState | undefined, right: RunState | undefined, look: Look, isKnown: (by: Applied) => boolean): RunState | undefined {
  const formats = new Map<string, readonly Entry[]>(), unshown: string[] = [];
  for (const [key, entries] of right?.formats ? left?.formats ?? [] : []) {
    const others = right!.formats!.get(key) ?? [], value = valueIn(look, key) ?? null, looksLike = (entry: Entry): boolean => equal(entry.value ?? null, value);
    const both = entries.filter(({ by, id }) => !by || (isKnown(by) && others.some((other) => other.id[0] === id[0] && other.id[1] === id[1])));
    const seen = both.findLast(({ by }) => !by || !wasOff(by, isKnown))!; // by whoever writes
    if (!seen.by || !looksLike(seen) || (key.startsWith('¶') && !look.paragraph)) continue;
    formats.set(key, both.length < entries.length ? both : entries);
    if (!looksLike(inForce(both))) unshown.push(key); // somebody has undone it meanwhile
  }
  if (!formats.size) return undefined;
  // One letter after another has the same, so they can be one run.
  const isSame = !unshown.length && Object.keys(left!).length === 1 && formats.size === left!.formats!.size && [...formats].every(([key, entries]) => left!.formats!.get(key) === entries);
  return isSame ? left : { formats, ...(unshown.length && { unshown }) };
}

// Gives the formatting in force that the document does not show yet of one run after another, which is shown from then on.
export function unshownFormats(): (run: ItemRun) => Formatting | undefined {
  const shown = byState(({ unshown = [], ...state } = {}) => ({ state, formats: formattingOf(unshown.map((key) => [key, inForce(state.formats!.get(key)!).value])) }));
  return (run) => {
    if (!run.state?.unshown) return undefined;
    const { state, formats } = shown(run.state);
    run.state = state;
    return formats;
  };
}

// That a format is on or off now has to be shown wherever it is. Nothing if it is not there.
export const withUnshown = (target: Applied) => byState((state): RunState | undefined => {
  const keys = [...(state?.formats ?? [])].filter(([, entries]) => entries.some(({ by }) => by === target)).map(([key]) => key);
  return keys.length ? { ...state, unshown: [...(state?.unshown ?? []), ...keys] } : undefined;
});

export function formattingOf(values: Iterable<readonly [key: string, value: unknown]>): Formatting {
  const props: Record<string, unknown> = {}, paragraph: Record<string, unknown> = {};
  for (const [key, value] of values) {
    if (key.startsWith('¶')) setEntry(paragraph, key.slice(1), value ?? null);
    else setEntry(props, key, value ?? null);
  }
  return { props, paragraph };
}

export const valueIn = ({ props, paragraph }: { readonly props: object; readonly paragraph?: object }, key: string): unknown =>
  key.startsWith('¶') ? entryOf(paragraph as Record<string, unknown>, key.slice(1)) : entryOf(props as Record<string, unknown>, key);
