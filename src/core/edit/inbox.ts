// Changes of others that have come but are not taken in yet, for those that they build on may still be on their way.
import { equal } from '../equal.ts';
import type { Change } from './change.ts';
import { malformed, type Refused } from './check.ts';
import type { History } from './history.ts';

export class Inbox {
  readonly #waiting = new Map<number, Map<number, Change>>(); // by client and seq
  readonly #strangers = new Set<number>();                    // who started from another document
  readonly #epoch: number | undefined;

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
      const reason = malformed(change) ?? this.#clash(change, history);
      if (reason) refused.push({ change, reason });
      else if (change.seq > history.known(change.client)) this.hold([change]);
    }
    return refused;
  }

  #clash(change: Change, history: History): string | undefined {
    const { client, seq, after } = change, known = history.of(client, seq)?.change;
    if (this.#epoch !== undefined && (client === this.#epoch || (seq === 1 && after[this.#epoch] !== 1))) {
      this.#strangers.add(client);
      this.#waiting.delete(client);
    }
    if (this.#strangers.has(client)) return 'It was made to another document, or to this one before its history was shortened';
    if (!known || known === change || (known.start === change.start && equal(known.ops, change.ops))) return undefined;
    return `There is another change ${seq} by ${client}: two people have the same number`;
  }

  hold(changes: Iterable<Change>): void {
    for (const change of changes) {
      const queue = this.#waiting.get(change.client);
      if (queue) queue.set(change.seq, change);
      else this.#waiting.set(change.client, new Map([[change.seq, change]]));
    }
  }

  // Takes out those that have all they build on. Each has to be in the history, or refused, before the next is asked for.
  *ready(history: () => History): Generator<Change> {
    const isReady = ({ after }: Change): boolean => {
      for (const client in after) if (history().known(Number(client)) < after[client]!) return false;
      return true;
    };
    for (let progress = true; progress; ) {
      progress = false;
      for (const [client, queue] of this.#waiting) {
        for (let next: Change | undefined; (next = queue.get(history().known(client) + 1)) && isReady(next); progress = true) {
          queue.delete(next.seq);
          yield next;
        }
        if (!queue.size) this.#waiting.delete(client);
      }
    }
  }
}
