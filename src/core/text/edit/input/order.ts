// What people do comes in its order, also if some of it takes a while: what is typed after Ctrl+V stands behind what was pasted, and
// the first letters of an equation wait for what writes in equations to be loaded.
export class Order {
  #last: Promise<void> | undefined;

  get isWaiting(): boolean { return this.#last !== undefined; }

  // Wait for all work put in order up through this call.
  settled(): Promise<void> { return this.#last ?? Promise.resolve(); }

  // At once, unless something before it is not done yet. Who gives a promise is done when that is.
  do(work: () => unknown): void {
    const going = this.#last ? this.#last.then(work) : work();
    if (!(going instanceof Promise)) return;
    const done = (): void => { if (this.#last === last) this.#last = undefined; };
    // What goes wrong is told as if nobody waited, and does not hold up the others.
    const last = this.#last = going.then(done, (problem: unknown) => { done(); void Promise.reject(problem); });
  }
}
