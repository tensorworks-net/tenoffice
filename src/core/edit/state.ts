// What a replica remembers of what people did to properties and sequences: who did it, in what order it counts, and what
// of it is in force.
import { entryOf, setEntry } from '../entries.ts';
import type { ChangeOp, ObjectId } from './change.ts';
import type { Elements, Formatting, Piece as Look } from './elements.ts';
import { isLater as isLaterChange, type Applied } from './history.ts';
import { BASE, Sequence, type Id, type Run } from './sequence.ts';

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
}
export type ItemRun = Run<RunState>;

export interface Mark {
  readonly by: Applied;
  readonly id: Id;
  readonly op: FormatOp;
}

// The elements of a list or text, or the rows of a grid.
export interface Order {
  readonly owner: ObjectId;              // the value they are the elements of
  readonly sequence: Sequence<RunState>;
  readonly elements: Elements;
  readonly marks: Map<number, Mark[]>;   // what each client formatted
  readonly moved: Set<ItemRun>;          // elements whose slot may be another now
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
const isLater = (a: Entry, b: Entry): boolean =>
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
const ENDLESS = 2 ** 40;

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

// What a run's state becomes with a format.
export interface NextState {
  from?: RunState | undefined;
  birth?: readonly unknown[];
  to?: RunState;
}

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

// Gives the formatting in force that the document does not show yet of one run after another, which is shown from then on. Those that
// were in the same state stay so.
export function unshownFormats(): (run: ItemRun) => Formatting | undefined {
  let from: RunState | undefined, to: RunState | undefined, formats: Formatting | undefined;
  return (run) => {
    if (!run.state?.unshown) return undefined;
    if (run.state !== from) {
      const { unshown = [], ...state } = (from = run.state);
      to = state;
      formats = formattingOf(unshown.map((key) => [key, inForce(state.formats!.get(key)!).value]));
    }
    run.state = to;
    return formats;
  };
}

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
