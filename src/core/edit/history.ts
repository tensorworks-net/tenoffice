// All changes that a replica has taken in: who made them, what they knew when they did, and which operation it was that
// brought something in. What someone else is missing is found without going through all of it.
import { opLength, type Change, type ChangeOp, type Version } from './change.ts';
import type { Id } from './sequence.ts';

export interface Applied {
  readonly change: Change;
  readonly at: number;                     // in the order they came here
  off: boolean;                            // undone
}

// What someone knew of someone else: from the change `seq` of theirs on, so many. In pairs, one after the other.
type Knowledge = number[];

const NOTHING_NEW: Version = Object.freeze({});

export class History {
  readonly #log: Applied[] = [];
  readonly #clients = new Map<number, Applied[]>();
  readonly #knowledge = new Map<number, Map<number, Knowledge>>();
  readonly #starts = new WeakMap<Change, number[]>(); // the counter of each operation, for changes of several
  readonly #epoch: number | undefined;
  #time = 0;

  // The epoch counts as someone who has made one change, which everybody has to know.
  constructor(epoch?: number) {
    this.#epoch = epoch;
  }

  get length(): number {
    return this.#log.length;
  }

  // Of the latest change of all.
  get time(): number {
    return this.#time;
  }

  get version(): Version {
    const version: Record<number, number> = {};
    for (const [client, changes] of this.#clients) version[client] = changes.length;
    if (this.#epoch !== undefined) version[this.#epoch] = 1;
    return version;
  }

  // How many changes of someone are known.
  known(client: number): number {
    return client === this.#epoch ? 1 : this.#clients.get(client)?.length ?? 0;
  }

  of(client: number, seq: number): Applied | undefined {
    return this.#clients.get(client)?.[seq - 1];
  }

  // What is new to someone since their last change, if they know all that is known here.
  newsFor(client: number): Version {
    let news: Record<number, number> | undefined;
    const tell = (other: number, count: number): void => {
      if (other !== client && this.#knownTo(client, Infinity, other) < count) (news ??= {})[other] = count;
    };
    if (this.#epoch !== undefined) tell(this.#epoch, 1);
    for (const [other, changes] of this.#clients) tell(other, changes.length);
    return news ?? NOTHING_NEW;
  }

  // How many changes of `other` the maker of a change knew then.
  knownBy({ client, seq, after }: Change, other: number): number {
    return after[other] ?? this.#knownTo(client, seq, other);
  }

  #knownTo(client: number, seq: number, other: number): number {
    const pairs = this.#knowledge.get(client)?.get(other) ?? [], at = lastWhere(pairs.length / 2, (i) => pairs[i * 2]! <= seq);
    return at < 0 ? 0 : pairs[at * 2 + 1]!;
  }

  // The last counter that someone had used by a change of theirs.
  endOf(client: number, seq: number): number {
    const { change } = this.of(client, seq) ?? {}, last = change?.ops.at(-1);
    return change ? (last ? this.startsOf(change).at(-1)! + opLength(last) : change.start) - 1 : 0;
  }

  add(change: Change): Applied {
    const { client, seq, after } = change, applied: Applied = { change, at: this.#log.length, off: false };
    this.#log.push(applied);
    const own = this.#clients.get(client);
    if (own) own.push(applied);
    else this.#clients.set(client, [applied]);
    for (const other in after) {
      let known = this.#knowledge.get(client);
      if (!known) this.#knowledge.set(client, (known = new Map()));
      const pairs = known.get(Number(other));
      if (pairs) pairs.push(seq, after[other]!);
      else known.set(Number(other), [seq, after[other]!]);
    }
    this.#time = Math.max(this.#time, change.time);
    return applied;
  }

  // Those that someone who has only the ones of `version` is missing, in an order in which they can be taken in.
  since(version: Version): Change[] {
    let from = this.#log.length;
    const known = new Map<number, number>();
    for (const [client, changes] of this.#clients) {
      const count = version[client] ?? 0;
      known.set(client, count);
      from = Math.min(from, changes[count]?.at ?? from);
    }
    return this.#log.slice(from).flatMap(({ change }) => (change.seq > known.get(change.client)! ? [change] : []));
  }

  // The first so many, in their order.
  first(count: number): Change[] {
    return this.#log.slice(0, count).map(({ change }) => change);
  }

  // The change that an id is from, and the operation of it.
  appliedOf([client, counter]: Id): Applied | undefined {
    const changes = this.#clients.get(client);
    return changes?.[lastWhere(changes.length, (i) => changes[i]!.change.start <= counter)];
  }

  opOf(id: Id): ChangeOp {
    const { change } = this.appliedOf(id) ?? {}, starts = change ? this.startsOf(change) : [];
    const at = lastWhere(starts.length, (i) => starts[i]! <= id[1]), op = change?.ops[at];
    if (!op || id[1] >= starts[at]! + opLength(op)) throw new RangeError(`There is no operation ${id.join('.')}`);
    return op;
  }

  // The counter at which each operation of a change begins. One that is just being made may still get more of them.
  startsOf(change: Change): readonly number[] {
    const { start, ops } = change;
    if (ops.length <= 1) return [start];
    let starts = this.#starts.get(change);
    if (!starts) this.#starts.set(change, (starts = [start]));
    while (starts.length < ops.length) starts.push(starts.at(-1)! + opLength(ops[starts.length - 1]!));
    return starts;
  }
}

// The last index for which something holds that holds up to some point; -1 if it never does.
function lastWhere(length: number, holds: (index: number) => boolean): number {
  let low = 0, high = length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (holds(middle)) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}
