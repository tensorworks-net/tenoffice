// What many values come to, in all the ways that pivot tables have.
import type { ErrorCode, PivotFunction, PivotValue, Scalar } from '../model.ts';

export class Total {
  records = 0;
  #filled = 0;                             // values that are not blank
  #numbers = 0;
  #sum = 0;
  #least = Infinity;
  #most = -Infinity;
  #product = 1;
  #mean = 0;                               // these two after Welford
  #squares = 0;
  #counted: number | undefined;            // what there is to add to the count for calculated items
  #error: ErrorCode | undefined;

  add(value: PivotValue): void {
    this.records++;
    if (value === null) return;
    this.#filled++;
    if (typeof value === 'object') this.#error ??= value.error;
    if (typeof value !== 'number') return;
    const count = ++this.#numbers, away = value - this.#mean;
    this.#sum += value;
    if (value < this.#least) this.#least = value;
    if (value > this.#most) this.#most = value;
    this.#product *= value;
    this.#mean += away / count;
    this.#squares += away * (value - this.#mean);
  }

  // What a calculated item comes to is counted by what its formula makes of the counts.
  addCalculated(value: PivotValue, count: number): void {
    this.add(value);
    this.#counted = (this.#counted ?? 0) + count - 1;
  }

  of(summary: PivotFunction): Scalar | undefined {
    const count = this.#numbers;
    if (summary === 'count') return this.#counted === undefined ? this.#filled || undefined : this.#filled + this.#counted;
    if (!this.#filled) return undefined;   // nothing there, and nothing is shown
    if (summary === 'countNums') return count;
    if (this.#error !== undefined) return { error: this.#error };
    switch (summary) {
      case 'sum': return this.#sum;
      case 'average': return count ? this.#sum / count : NOTHING;
      case 'max': return count ? this.#most : 0;
      case 'min': return count ? this.#least : 0;
      case 'product': return count ? this.#product : 0;
      case 'var': return count > 1 ? this.#squares / (count - 1) : NOTHING;
      case 'stdDev': return count > 1 ? Math.sqrt(this.#squares / (count - 1)) : NOTHING;
      case 'varp': return count ? this.#squares / count : NOTHING;
      case 'stdDevp': return count ? Math.sqrt(this.#squares / count) : NOTHING;
    }
  }
}
const NOTHING: Scalar = { error: '#DIV/0!' };
