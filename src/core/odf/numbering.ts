// How the numbers of paragraphs in shapes go on. For us, as in DrawingML, a paragraph without a number ends the count of its
// level, and those after one that starts at 3 say the same. In OpenDocument the count goes on after a paragraph without a
// number that is in the list, and only the item that starts anew says so.
import type { Bullet } from '../text/properties.ts';

interface Count { readonly scheme: string; readonly start: number; readonly value: number }
const schemeOf = ({ scheme = 'arabicPeriod' }: Bullet): string => scheme;

class Counts {
  readonly #goesOn: boolean;               // after a paragraph without a number
  readonly #levels: (Count | undefined)[] = [];

  constructor(goesOn: boolean) {
    this.#goesOn = goesOn;
  }

  // The number of the next paragraph. `restart`: where it starts anew.
  next(level: number, bullet: Bullet | undefined, restart?: number): number | undefined {
    const levels = this.#levels, isNumber = bullet?.type === 'number';
    levels.length = Math.min(levels.length, isNumber || (bullet && this.#goesOn) ? level + 1 : level);
    if (!isNumber) return undefined;
    const before = levels[level], scheme = schemeOf(bullet), start = restart ?? bullet.start ?? 1;
    const value = restart === undefined && before?.scheme === scheme && (this.#goesOn || before.start === start) ? before.value + 1 : start;
    levels[level] = { scheme, start, value };
    return value;
  }

  // The start of those that a paragraph with this number would go on from.
  startOf(level: number, bullet: Bullet, value: number): number | undefined {
    const before = this.#levels[level];
    return before?.scheme === schemeOf(bullet) && before.value + 1 === value ? before.start : undefined;
  }
}

// The bullets of a text that is read, with the starts that give them their numbers. A bullet is of type 'none' for a
// paragraph in a list that does not show one, and absent outside of lists.
export class NumbersRead {
  readonly #theirs = new Counts(true);
  readonly #ours = new Counts(false);

  next(level: number, bullet: Bullet | undefined, restart?: number): Bullet | undefined {
    const value = this.#theirs.next(level, bullet, restart);
    let shown = bullet;
    if (value !== undefined) {
      const { start: _, ...rest } = bullet!, start = this.#ours.startOf(level, rest, value) ?? value;
      shown = start === 1 ? rest : { ...rest, start };
    }
    this.#ours.next(level, shown);
    return shown;
  }
}

// Whether the paragraphs of a text that is written have the numbers that they have there anyway.
export class NumbersWritten {
  readonly #theirs = new Counts(true);
  readonly #ours = new Counts(false);

  next(level: number, bullet: Bullet | undefined): boolean {
    const value = this.#ours.next(level, bullet), goesOn = value !== undefined && this.#theirs.startOf(level, bullet!, value) !== undefined;
    this.#theirs.next(level, bullet, goesOn ? undefined : value);
    return goesOn;
  }
}
