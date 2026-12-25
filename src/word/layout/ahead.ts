// Measures the tables that come next before the page they are on is laid out. All of a table has to be measured before the
// first of its rows can be placed, which for the largest takes seconds; here it is done row by row, so that an application
// can do something else in between. Nothing depends on it: what is not measured yet, or for another width, the page measures.
import type { Context } from './context.ts';
import { isDynamic } from './formatter.ts';
import { columnBoxes, marginBox, type Sections } from './sections.ts';
import { roomOf } from './stretch.ts';
import type { PageStart } from './types.ts';

const NEAR = 100;                          // blocks: about as many as go on a page

export class TablesAhead {
  readonly #context: Context;
  #block = 0;                              // the tables before it are measured
  #steps: Iterator<void, unknown> | undefined;

  constructor(context: Context) { this.#context = context; }

  // Goes on by about a row. False if there is nothing more to do for the page that begins there.
  step(sections: Sections, start: PageStart): boolean {
    if (this.#steps) {
      if (this.#steps.next().done) this.#steps = undefined;
      return true;
    }
    const { blocks } = this.#context.document.body;
    this.#block = Math.max(this.#block, start.at.block);
    for (const end = Math.min(start.at.block + NEAR, sections.starts[start.section + 1]!); this.#block < end; this.#block++) {
      if (blocks[this.#block]!.type !== 'table') continue;
      this.#steps = this.#table(this.#block++, this.#width(sections, start));
      return true;
    }
    return false;
  }

  *#table(block: number, width: number): Generator<void, void> {
    const { source: { body }, anywhere } = this.#context;
    yield* body.preparing(block);
    const format = body.format(block);
    if (format.kind === 'table' && !isDynamic(format)) yield* this.#context.measuring(format, width, anywhere);
  }

  // Of the column that the table will most likely be in: the first.
  #width(sections: Sections, start: PageStart): number {
    const { pageless } = this.#context.source.options, { props } = sections.list[start.section]!;
    if (pageless) return roomOf(pageless).width;
    return columnBoxes(props, marginBox(props, start.number, this.#context.document.settings))[0]!.width;
  }
}
