// Which formulas are to be calculated, and when. A formula that changed makes those that use it dirty, and so on. Each
// counts how many of the cells and ranges it uses are dirty as well, and its turn comes when none is left.
import { eachUser, type Formula, type Graph, type RangeNode } from './graph.ts';
import type { CellAddress } from './moves.ts';

export class Schedule {
  readonly #graph: Graph;
  readonly #onDirty: (formula: Formula) => void;
  #count = 0;                              // of the formulas that are dirty
  #list: Formula[] = [];                   // those and some that were, in the order in which they became so
  #ready: Formula[] = [];                  // may be done now; `next` looks again
  #partly: RangeNode[] = [];               // ranges that have dirty cells, or had some
  #round = 1;
  #early = 0;                              // how many formulas were done before their turn, for they are looked at
  #notes: CellAddress[] | undefined;       // while suspended: cells that have another value
  #onLoad: Map<Formula, boolean> | undefined; // marked in the file, with true for only the first cell of a fixed array

  constructor(graph: Graph, onDirty: (formula: Formula) => void) {
    this.#graph = graph;
    this.#onDirty = onDirty;
  }

  get size(): number {
    return this.#count;
  }
  // Also those that are added meanwhile.
  *dirty(): Generator<Formula> {
    for (let i = 0; i < this.#list.length; i++) if (this.#list[i]!.dirty) yield this.#list[i]!;
  }

  // The file can ask to refresh individual results. Unlike an edit, this
  // does not invalidate cached users. Other marked cells wait through wait().
  onLoad(formula: Formula, firstOnly: boolean): void {
    (this.#onLoad ??= new Map()).set(formula, firstOnly);
  }
  refresh(): void {
    if (!this.#onLoad) return;
    for (const formula of this.#onLoad.keys()) {
      if (formula.dirty || formula.program!.foreign) this.#onLoad.delete(formula);
      else {
        this.#add(formula);
        this.#ready.push(formula);
      }
    }
    if (!this.#onLoad.size) this.#onLoad = undefined;
  }
  firstOnly(formula: Formula): boolean {
    return this.#onLoad?.get(formula) === true;
  }

  // This formula has to be calculated, and all that use it.
  mark(formula: Formula): void {
    if (formula.dirty) return;
    if (!this.#count) [this.#list, this.#partly] = [[], []];
    const list = this.#list, start = list.length;
    this.#add(formula);
    const add = (one: Formula): void => {
      if (!one.dirty) this.#add(one);
    };
    const user = (one: Formula): void => {
      one.pending++;
      add(one);
    };
    const range = (node: RangeNode): void => {
      // When it waits already, so do its users, but for those that were done before their turn since it told them.
      const isFirst = !node.pending++, { early } = node;
      node.early = this.#early;
      if (isFirst) this.#partly.push(node);
      if (isFirst || early !== this.#early) eachUser(node.users, isFirst ? user : add);
    };
    for (let i = start; i < list.length; i++) this.#uses(list[i]!, user, range); // grows
    for (let i = start; i < list.length; i++) if (list[i]!.pending === 0) this.#ready.push(list[i]!);
  }
  #add(formula: Formula): void {
    formula.dirty = true;
    this.#count++;
    this.#list.push(formula);
    this.#onDirty(formula);
  }

  // A cell has another value. Call `newRound` before each batch of them: a range tells its users once in a round.
  touch(sheet: number, row: number, column: number): void {
    if (this.#notes) return void this.#notes.push({ sheet, row, column });
    this.#graph.direct(sheet, row, column, (user) => this.mark(user));
    this.#graph.ranges(sheet, row, column, (range) => {
      if (range.touched === this.#round) return;
      range.touched = this.#round;
      eachUser(range.users, (user) => this.mark(user));
    });
  }
  newRound(): void {
    this.#round++;
  }

  // The formula has its value.
  complete(formula: Formula): void {
    if (formula.pending) this.#early++;
    formula.dirty = false;
    this.#count--;
    if (!this.#onLoad?.delete(formula)) this.#uses(formula, this.#done, this.#lessPending);
    else if (!this.#onLoad.size) this.#onLoad = undefined;
    const { waiting } = formula;
    formula.waiting = undefined;
    waiting?.forEach(this.#done);
  }
  readonly #done = (user: Formula): void => {
    if (--user.pending === 0 && user.dirty) this.#ready.push(user);
  };
  readonly #lessPending = (node: RangeNode): void => {
    if (--node.pending === 0) eachUser(node.users, this.#done);
  };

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

  // Takes everything off the list, so that the graph can be changed. From now on cells that are touched are only noted. Gives what
  // was dirty, for `resume`.
  suspend(): Formula[] {
    const list = [...this.dirty()];
    this.#onLoad = undefined;
    for (const formula of list) {
      formula.dirty = false;
      formula.pending = 0;
      formula.waiting = undefined;
    }
    for (const node of this.#partly) node.pending = 0;
    this.#count = 0;
    [this.#list, this.#ready, this.#partly, this.#notes] = [[], [], [], []];
    return list;
  }
  // The cells noted so far, to be touched where they are by now.
  notes(): readonly CellAddress[] {
    return this.#notes!.splice(0);
  }
  resume(formulas: Iterable<Formula>): void {
    const notes = this.#notes!;
    this.#notes = undefined;
    this.newRound();
    for (const { sheet, row, column } of notes) this.touch(sheet, row, column);
    for (const formula of formulas) this.mark(formula);
  }

  // Visits those who use the cells of a formula, and the ranges that these are in: once for each cell.
  #uses(formula: Formula, user: (user: Formula) => void, range: (node: RangeNode) => void): void {
    const { sheet, row, column, several } = formula;
    if (!several) {
      this.#graph.direct(sheet, row, column, user);
      this.#graph.ranges(sheet, row, column, range);
      return;
    }
    const { top, left, bottom, right } = several.area;
    for (let r = top; r <= bottom; r++) {
      for (let c = left; c <= right; c++) {
        this.#graph.direct(sheet, r, c, user);
        this.#graph.ranges(sheet, r, c, range);
      }
    }
  }
}
