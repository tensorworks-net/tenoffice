// How much each person may send, so that nobody can keep the others from working, by mistake or on purpose. Somebody who puts
// in a picture sends a lot at once, and somebody who writes never does; so there is an amount that may be used up at any time,
// and that grows again bit by bit.
import { opLength, type Change, type ChangeOp } from '../core/edit/change.ts';

export interface Limits {
  // Bytes in one message. More is not taken, and whoever has written it is told so: a film, say, that is put into a document. What
  // carries the messages may have a limit of its own, which has to be no lower, or a page would try again and again.
  readonly message: number;
  readonly things: number;                 // values in one change: numbers, texts, lists. A byte can stand for a hundred in memory
  readonly atOnce: number;                 // bytes that somebody may send in a moment
  readonly perSecond: number;              // and what is added to that, up to as many
  // What the changes of one person may take of the memory of the room, until the history is begun anew. With that, and with who
  // is let in, there is an end to what a room can grow to.
  readonly inAll: number;
  readonly seats: number;                  // how often one person may be here at the same time
}
export const LIMITS: Limits = { message: 64e6, things: 3e6, atOnce: 64e6, perSecond: 1e6, inAll: 512e6, seats: 50 };

const EACH = 1000;                         // bytes that a message counts more than it has, for it has to be looked at

export class Allowances {
  readonly #limits: Limits;
  readonly #used = new Map<string, { amount: number; time: number }>();

  constructor(limits: Limits) {
    this.#limits = limits;
  }

  // Takes so much from what someone has left, or says how many milliseconds they have to wait for it.
  take(person: string, bytes: number, now = performance.now()): number {
    const { atOnce, perSecond } = this.#limits, size = Math.min(bytes + EACH, atOnce), used = this.#usedBy(person, now);
    if (used + size > atOnce) return Math.ceil(((used + size - atOnce) / perSecond) * 1000);
    this.#used.set(person, { amount: used + size, time: now });
    return 0;
  }

  // Counts what has been done for somebody: that shows only afterwards, and they have to wait before the next time.
  charge(person: string, bytes: number, now = performance.now()): void {
    this.#used.set(person, { amount: this.#usedBy(person, now) + bytes, time: now });
  }

  #usedBy(person: string, now: number): number {
    const before = this.#used.get(person);
    return before ? Math.max(0, before.amount - ((now - before.time) / 1000) * this.#limits.perSecond) : 0;
  }

  // Of those who have used up nothing there is nothing to remember.
  forget(now = performance.now()): void {
    for (const person of this.#used.keys()) if (!this.#usedBy(person, now)) this.#used.delete(person);
  }
}

// About how much memory a room needs for a value in a change, in bytes: it is in the history, in the document, and there is
// something to be remembered about it (test/room.memory.ts measures it).
export function sizeOf(value: unknown): number {
  if (typeof value === 'string') return 60 + 6 * value.length;
  if (typeof value !== 'object' || value === null) return 30;
  if (value instanceof Uint8Array) return 300 + value.length;
  let size = 180;
  if (Array.isArray(value)) for (const item of value) size += sizeOf(item);
  else for (const inner of Object.values(value)) size += 30 + sizeOf(inner);
  return size;
}

// What a change takes of the memory at most, whatever is in it. Of letters that are typed one behind the other only the first is
// a change by itself. Whatever is moved in a list gets another place, each for itself, and so do rows that are sorted.
export const costOf = ({ ops, typed = '', heard = [] }: Change): number =>
  1500 + sizeOf(ops) + 50 * typed.length + 150 * heard.length + ops.reduce((sum, op) => sum + PLACED * placesIn(op), 0);
const PLACED = 700;
function placesIn(op: ChangeOp): number {
  if ('move' in op) return opLength(op);
  return 'carry' in op ? op.carry.reduce((sum, [[, , rows]]) => sum + rows, 0) : 0;
}
