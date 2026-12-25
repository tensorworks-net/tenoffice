// Changes of others that have come but are not taken in yet, for those that they build on may still be on their way.
//
// People who type at the same time hear of each other's letters, so of two stretches neither can be taken in before the
// other. They are handed out in pieces, as far as each can go, and whoever has to wait is looked at again when what they
// wait for is there.
import { equal } from '../equal.ts';
import type { Change, Heard, Version } from './change.ts';
import { forgets, malformed, type Refused } from './check.ts';
import type { History } from './history.ts';
import { countOf, partOf } from './typing.ts';

// The change by itself (`from` is 0), or some of the letters that follow it. Only the first of these has news.
export interface Piece {
  readonly change: Change;
  readonly from: number;
  readonly to: number;
  readonly news: readonly Heard[];
}

// What has come of one person, by `seq`. Two may overlap, for everyone sends what they think is missing.
interface Queue {
  changes: Change[];
  next: number;                            // the one to go on with
  heard: number | undefined;               // and with which of its news. Undefined if it was not looked at yet
}
interface Need {
  readonly client: number;
  readonly count: number;                  // of their changes
}

// How far the handing out has come.
interface Turn {
  readonly clients: number[];              // still to be looked at
  readonly waiting: Map<number, Need[]>;   // by whom they wait for
  client: number | undefined;              // whose turn it is
  last?: number | undefined;               // from whom the last piece was
  first: number;                           // how many of theirs were known when their turn began
  known: number;                           // and before that piece
}
const NONE: readonly never[] = [];

export class Inbox {
  readonly #waiting = new Map<number, Queue>();
  readonly #strangers = new Set<number>(); // who started from another document
  readonly #epoch: number | undefined;
  #turn: Turn | undefined;

  constructor(epoch?: number) {
    this.#epoch = epoch;
  }

  get isEmpty(): boolean {
    return this.#waiting.size === 0;
  }

  // Returns those that will never do.
  receive(changes: Iterable<Change>, history: History): Refused[] {
    const refused: Refused[] = [];
    for (const change of changes) {
      const reason = malformed(change) ?? this.#strange(change) ?? clash(change, history);
      if (reason) refused.push({ change, reason });
      else if (change.seq + countOf(change) - 1 > history.known(change.client)) this.hold([change]);
    }
    return refused;
  }

  #strange({ client, seq, after }: Change): string | undefined {
    if (this.#epoch !== undefined && (client === this.#epoch || (seq === 1 && after[this.#epoch] !== 1))) {
      this.#strangers.add(client);
      this.#waiting.delete(client);
    }
    return this.#strangers.has(client) ? 'It was made to another document, or to this one before its history was shortened' : undefined;
  }

  // Nobody waits any longer.
  empty(): Refused[] {
    const left = [...this.#waiting.values()].flatMap(({ changes, next }) => changes.slice(next));
    this.#waiting.clear();
    this.#turn = undefined;
    return left.map((change) => ({ change, reason: 'It builds on something that is not here' }));
  }

  hold(changes: Iterable<Change>): void {
    this.#turn = undefined;
    for (const change of changes) {
      let queue = this.#waiting.get(change.client);
      if (!queue) this.#waiting.set(change.client, (queue = { changes: [], next: 0, heard: undefined }));
      if (queue.next) queue.changes = queue.changes.slice(queue.next);
      queue.next = 0;
      queue.heard = undefined;
      let at = queue.changes.length;
      while (at > 0 && queue.changes[at - 1]!.seq > change.seq) at--;
      if (!at || !equal(queue.changes[at - 1], change)) queue.changes.splice(at, 0, change);
    }
  }

  // Hands out what has all it builds on, piece by piece, until there is nothing left that has. Each is to be in the history
  // when the next one is asked for, or the change it is from is dropped.
  next(history: History, refused: Refused[]): Piece | undefined {
    this.#turn ??= { clients: [...this.#waiting.keys()].reverse(), waiting: new Map(), client: undefined, first: 0, known: 0 };
    for (const turn = this.#turn; ; turn.client = turn.clients.pop()) {
      const { client } = turn;
      if (client === undefined) {
        if (turn.clients.length) continue;
        this.#turn = undefined;
        return undefined;
      }
      const known = history.known(client), queue = this.#waiting.get(client);
      if (turn.last !== client) turn.first = known;
      else if (turn.known === known && queue) this.#drop(queue);
      turn.last = client;
      turn.known = known;
      const next = queue && this.#goOn(client, queue, known, history, refused);
      if (next && 'change' in next) return next;
      turn.last = undefined;
      // Now it is up to others, or others can go on.
      if (next) insert(turn.waiting, next.client, { client, count: next.count });
      const others = known > turn.first ? turn.waiting.get(client) : undefined;
      while (others?.length && others.at(-1)!.count <= known) turn.clients.push(others.pop()!.client);
    }
  }

  // The next piece from one person, or what is missing for it that others have done.
  #goOn(client: number, queue: Queue, known: number, history: History, refused: Refused[]): Piece | Need | undefined {
    const change = this.#next(client, queue, history, refused);
    if (!change) return undefined;
    const from = known + 1 - change.seq;
    if (!from) return missing(change.after, history) ?? { change, from, to: 1, news: NONE };
    const { typed = '', heard = NONE } = change, first = queue.heard!;
    let at = first;
    for (; at < heard.length && heard[at]![0] === from - 1; at++) {
      const [, other, count] = heard[at]!;
      if (history.known(other) < count) return { client: other, count };
    }
    queue.heard = at;
    return { change, from, to: (at < heard.length ? heard[at]![0] : typed.length) + 1, news: at > first ? heard.slice(first, at) : NONE };
  }

  // The change of someone that goes on from what is known of them.
  #next(client: number, queue: Queue, history: History, refused: Refused[]): Change | undefined {
    for (; queue.next < queue.changes.length; this.#drop(queue)) {
      const change = queue.changes[queue.next]!, done = history.known(client) + 1 - change.seq;
      if (done < 0) return undefined;
      const isLeft = done < countOf(change);
      if (isLeft && queue.heard !== undefined) return change;
      if (queue.heard !== undefined) continue;
      const reason = clash(change, history) ?? (isLeft ? forgets(change, done, history) : undefined);
      if (reason) refused.push({ change, reason });
      else if (isLeft) {
        queue.heard = change.heard?.findIndex(([letter]) => letter >= done - 1) ?? 0;
        if (queue.heard < 0) queue.heard = change.heard!.length;
        return change;
      }
    }
    this.#waiting.delete(client);
    return undefined;
  }

  #drop(queue: Queue): void {
    queue.next++;
    queue.heard = undefined;
  }
}

// Why something cannot be by whom it says it is: they have done something else.
function clash(change: Change, history: History): string | undefined {
  const { client, seq } = change, known = history.by(client, seq - 1, seq + countOf(change) - 1);
  if (!known.length || (known[0]!.ops === change.ops && known.length === 1 && known[0]!.typed === change.typed)) return undefined;
  const start = history.endOf(client, seq - 1) + 1;
  const different = known.find((part) => !equal(part, partOf(change, start, part.seq - seq, part.seq - seq + countOf(part))));
  return different && `There is another change ${different.seq} by ${client}: two people have the same number`;
}

function missing(after: Version, history: History): Need | undefined {
  for (const client in after) if (history.known(Number(client)) < after[client]!) return { client: Number(client), count: after[client]! };
  return undefined;
}

// The one who needs the least comes last.
function insert(waiting: Map<number, Need[]>, client: number, need: Need): void {
  const all = waiting.get(client);
  if (!all) return void waiting.set(client, [need]);
  let at = all.length;
  while (at > 0 && all[at - 1]!.count < need.count) at--;
  all.splice(at, 0, need);
}
