// Which formulas are to be calculated, and when. A formula that changed makes those that use it dirty, and so on. Each
// counts how many of the cells and ranges it uses are dirty as well, and its turn comes when none is left.
import type { Formula, Graph } from './graph.ts';

export class Schedule {
  readonly dirty = new Set<Formula>();
  readonly #graph: Graph;
  readonly #onDirty: (formula: Formula) => void;
  #ready: Formula[] = [];                  // may be done now; `next` looks again
  #round = 1;

  constructor(graph: Graph, onDirty: (formula: Formula) => void) {
    this.#graph = graph;
    this.#onDirty = onDirty;
  }

  // This formula has to be calculated, and all that use it.
  mark(formula: Formula): void {
    if (formula.dirty) return;
    const queue: Formula[] = [];
    const add = (one: Formula): void => {
      if (one.dirty) return;
      one.dirty = true;
      this.dirty.add(one);
      this.#onDirty(one);
      queue.push(one);
    };
    add(formula);
    for (const one of queue) { // grows
      this.#uses(one, (user) => {
        user.pending++;
        add(user);
      }, 1);
    }
    for (const one of queue) if (one.pending === 0) this.#ready.push(one);
  }

  // A cell has another value. Call `newRound` before each batch of them: a range tells its users once in a round.
  touch(sheet: number, row: number, column: number): void {
    this.#graph.direct(sheet, row, column, (user) => this.mark(user));
    this.#graph.ranges(sheet, row, column, (range) => {
      if (range.touched === this.#round) return;
      range.touched = this.#round;
      for (const user of range.dependents) this.mark(user);
    });
  }
  newRound(): void {
    this.#round++;
  }

  // The formula has its value.
  complete(formula: Formula): void {
    formula.dirty = false;
    this.dirty.delete(formula);
    const done = (user: Formula): void => {
      if (--user.pending === 0 && user.dirty) this.#ready.push(user);
    };
    this.#uses(formula, done, -1);
    const { waiting } = formula;
    formula.waiting = undefined;
    waiting?.forEach(done);
  }

  // While calculating it, a formula turned out to need others that are dirty.
  wait(formula: Formula, others: readonly Formula[]): void {
    for (const other of others) (other.waiting ??= []).push(formula);
    formula.pending += others.length;
  }

  // The next formula that needs nothing dirty.
  next(): Formula | undefined {
    for (;;) {
      const formula = this.#ready.pop();
      if (!formula || (formula.dirty && formula.pending === 0)) return formula;
    }
  }

  // Takes everything off the list and gives it back, to be marked again when the graph has been changed.
  suspend(): Formula[] {
    const list = [...this.dirty];
    for (const formula of list) this.complete(formula);
    this.#ready = [];
    return list;
  }

  // Visits those who use the cells of a formula: once for each cell, and once for each range that begins (`by` is 1) or
  // ceases (-1) to have dirty cells.
  #uses({ area: { sheet, top, left, bottom, right } }: Formula, visit: (user: Formula) => void, by: 1 | -1): void {
    for (let row = top; row <= bottom; row++) {
      for (let column = left; column <= right; column++) {
        this.#graph.direct(sheet, row, column, visit);
        this.#graph.ranges(sheet, row, column, (range) => {
          range.pending += by;
          if (range.pending === (by === 1 ? 1 : 0)) range.dependents.forEach(visit);
        });
      }
    }
  }
}
