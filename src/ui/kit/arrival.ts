// Whether all has come that a document is to be seen with: its fonts, what paints its charts, its pictures. What a view shows is laid out
// with what there is and says what else it needs, so that is known only once nothing more is asked for.
export class Arrival {
  isOver = false;
  readonly promise: Promise<void>;
  #done!: () => void;

  constructor() { this.promise = new Promise((done) => { this.#done = done; }); }

  // Nothing is asked for any more, but for the `pictures` that are on their way.
  end(pictures?: Promise<unknown>): void {
    if (this.isOver) return;
    this.isOver = true;
    if (pictures) void pictures.catch(() => {}).then(this.#done);
    else this.#done();
  }
}
