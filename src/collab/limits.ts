// How much each person may send. Somebody who puts in a picture sends a lot at once, and somebody who writes never does;
// so there is an amount that may be used up at any time, and that grows again bit by bit.
export interface Limits {
  readonly message: number;                // bytes in one message. Whoever sends more is turned away
  readonly atOnce: number;                 // bytes that somebody may send in a moment
  readonly perSecond: number;              // and what is added to that, up to as many
}
export const LIMITS: Limits = { message: 64e6, atOnce: 64e6, perSecond: 1e6 };

const EACH = 1000;                         // bytes that a message counts more than it has, for it has to be looked at

export class Allowances {
  readonly #limits: Limits;
  readonly #used = new Map<string, { amount: number; time: number }>();

  constructor(limits: Limits) {
    this.#limits = limits;
  }

  // Takes so much from what someone has left, or says how many milliseconds they have to wait for it.
  take(person: string, bytes: number, now = performance.now()): number {
    const { atOnce, perSecond } = this.#limits, before = this.#used.get(person), size = Math.min(bytes + EACH, atOnce);
    const used = before ? Math.max(0, before.amount - ((now - before.time) / 1000) * perSecond) : 0;
    if (used + size > atOnce) return Math.ceil(((used + size - atOnce) / perSecond) * 1000);
    this.#used.set(person, { amount: used + size, time: now });
    return 0;
  }

  // Of those who have used up nothing there is nothing to remember.
  forget(now = performance.now()): void {
    for (const [person, { amount, time }] of this.#used) if (((now - time) / 1000) * this.#limits.perSecond >= amount) this.#used.delete(person);
  }
}
