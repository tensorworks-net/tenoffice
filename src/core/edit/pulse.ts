// Does something soon after it was asked for, however often that is: one at a time, and at most once in so many
// milliseconds. The first time it is done at once, so whoever does something now and then does not wait.
export class Pulse {
  readonly #work: () => void | Promise<void>;
  readonly #every: number;
  #last = -Infinity;
  #isAsked = false;
  #isStopped = false;
  #running: Promise<void> | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(every: number, work: () => void | Promise<void>) {
    this.#every = every;
    this.#work = work;
  }

  ask(): void {
    if (this.#isStopped) return;
    this.#isAsked = true;
    if (this.#running || this.#timer !== undefined) return;
    const wait = this.#last + this.#every - performance.now();
    this.#timer = setTimeout(() => void this.#run(), Math.max(wait, 0));
  }

  // Does what was asked for without waiting any longer, and is fulfilled when that is done.
  async settle(): Promise<void> {
    while (this.#running || (this.#isAsked && !this.#isStopped)) await (this.#running ?? this.#run());
  }

  // What is being done now is done to its end.
  stop(): void {
    this.#isStopped = true;
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  #run(): Promise<void> {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#isAsked = false;
    this.#last = performance.now();
    this.#running = (async () => {
      try {
        await this.#work();
      } finally {
        this.#running = undefined;
        if (this.#isAsked) this.ask();
      }
    })();
    return this.#running;
  }
}
