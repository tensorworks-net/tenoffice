// Which versions of a document there were, for as long as it exists. A version is how many changes there were of everybody
// who ever had it open, and in a year that is thousands of numbers; so of each moment there is only what came since the one
// before. The longer ago, the fewer are kept: one every ten minutes of the last day, one an hour of the last month, then one a
// day. Those with a name stay. That is seen to once a day.
import type { Version } from '../core/edit/change.ts';
import type { Moment } from '../core/edit/versions.ts';
import type { Counts } from './words.ts';

export interface Mark {
  readonly time: number;                   // milliseconds since 1970
  readonly news: Counts;                   // of whom there were more changes than at the mark before, and how many
  readonly name?: string;
}

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const KEPT: readonly (readonly [since: number, every: number])[] = [[DAY, 10 * MINUTE], [30 * DAY, HOUR], [Infinity, DAY]];

export class Moments {
  #marks: Mark[];
  readonly #last: Map<number, number>;     // the version of the last one

  constructor(marks: readonly Mark[] = []) {
    this.#marks = [...marks];
    this.#last = new Map(marks.flatMap(({ news }) => news));
  }

  get marks(): readonly Mark[] {
    return this.#marks;
  }

  // Whether the last one is so long ago that there should be another before something is added.
  isDue(time: number): boolean {
    return time - (this.#marks.at(-1)?.time ?? -Infinity) >= 10 * MINUTE;
  }

  add(time: number, version: Iterable<readonly [client: number, count: number]>, name?: string): void {
    const news = Array.from(version).filter(([client, count]) => this.#last.get(client) !== count);
    if (!news.length && name === undefined) return;
    for (const [client, count] of news) this.#last.set(client, count);
    const isNewDay = Math.floor(time / DAY) > Math.floor((this.#marks.at(-1)?.time ?? Infinity) / DAY);
    this.#marks.push({ time, news, ...(name !== undefined && { name }) });
    if (isNewDay) this.#thin(time);
  }

  #thin(now: number): void {
    const kept: Mark[] = [];
    let before: Counts = [];               // what was new at those that were left out since the last one that stays
    for (const [i, mark] of this.#marks.entries()) {
      const { time, name } = mark, next = this.#marks[i + 1], every = KEPT.find(([since]) => now - time < since)![1];
      const isNeeded = name !== undefined || !next || next.time - (kept.at(-1)?.time ?? -Infinity) > every;
      const news = before.length ? [...new Map([...before, ...mark.news])] : mark.news;
      before = isNeeded ? [] : news;
      if (isNeeded) kept.push(news === mark.news ? mark : { ...mark, news });
    }
    this.#marks = kept;
  }

  // Each with its version, which is made when it is asked for.
  get all(): readonly Moment[] {
    const marks = this.#marks;
    return marks.map(({ time, name }, i): Moment => ({
      time, ...(name !== undefined && { name }),
      get version(): Version { return Object.fromEntries(marks.slice(0, i + 1).flatMap(({ news }) => news)); },
    }));
  }
}
