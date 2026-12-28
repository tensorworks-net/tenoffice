// Whether all has come that a document is to be seen with: its fonts, what paints its charts, its pictures. What a view shows is laid out
// with what there is and says what else it needs, so that is known only once nothing more is asked for. Until then nobody sees it: it is
// laid out, but not painted, for all of that would be done again. Fonts that take longer than anybody waits for them are done without.
import type { WebFonts } from '../../core/fonts/web.ts';

const PATIENCE = 400;                      // milliseconds: less than that of the shell, which shows then what there is

export class Arrival {
  isOver = false;
  readonly promise: Promise<void>;
  readonly #draw: () => Promise<unknown> | undefined;
  readonly #late: ReturnType<typeof setTimeout>;
  #done!: () => void;
  #isLate = false;
  #isLeftOut = false;

  // `draw`: does so now, and says when the pictures in it are there.
  constructor(draw: () => Promise<unknown> | undefined) {
    this.#draw = draw;
    this.promise = new Promise((done) => { this.#done = done; });
    this.#late = setTimeout(() => { this.#make(); }, PATIENCE);
  }

  // Whether what is painted now is going to be seen.
  isTimeFor(web: WebFonts): boolean {
    const isTime = this.isOver || this.#isLate || !web.isWaiting;
    this.#isLeftOut = !isTime;
    return isTime;
  }

  // Nothing is asked for any more, but for the `pictures` that are on their way.
  end(pictures?: Promise<unknown>): void {
    if (this.isOver) return;
    const last = this.#make() ?? pictures; // what was asked for may not have come
    this.isOver = true;
    if (last) void last.catch(() => {}).then(this.#done);
    else this.#done();
  }

  // What was left out until now.
  #make(): Promise<unknown> | undefined {
    clearTimeout(this.#late);
    this.#isLate = true;
    return this.#isLeftOut ? this.#draw() : undefined;
  }

  // The view is gone: what is still on its way is not painted when it comes.
  stop(): void {
    clearTimeout(this.#late);
    this.#isLeftOut = false;
  }
}
