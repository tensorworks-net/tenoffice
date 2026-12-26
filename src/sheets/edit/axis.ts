// Where the rows or columns of a sheet are, by index and by identity: a picture of their sequence, for asking many times.
import { BASE, type Id, type Sequence } from '../../core/edit/sequence.ts';

// Rows that came in together and are together still, or are all gone.
interface Stretch {
  readonly client: number;
  readonly counter: number;
  readonly length: number;
  readonly index: number;                  // or how many are before it, if it is not there
  readonly shown: boolean;
}

export class Axis {
  readonly #shown: Stretch[] = [];                          // by index
  readonly #clients = new Map<number, Stretch[]>();         // by counter

  constructor(sequence: Sequence<unknown>) {
    let index = 0;
    for (const { client, counter, length, visible } of sequence.runs()) {
      const stretch = { client, counter, length, index, shown: visible }, own = this.#clients.get(client);
      if (own) own.push(stretch);
      else this.#clients.set(client, [stretch]);
      if (!visible) continue;
      this.#shown.push(stretch);
      index += length;
    }
    for (const own of this.#clients.values()) own.sort((a, b) => a.counter - b.counter);
  }

  // Where a row of the beginning is now, less than 0 if it is gone.
  readonly now = (row: number): number => this.find(BASE, row);

  idAt(index: number): Id {
    const { client, counter, index: first } = this.#shown[lastWhere(this.#shown.length, (i) => this.#shown[i]!.index <= index)] ?? none();
    return [client, counter + index - first];
  }

  // The index, or ~n if it is not there and n are before it: a hundred thousand formulas ask this at once. What nobody
  // has ever heard of is as if it had been deleted at the beginning.
  find(client: number, counter: number): number {
    const own = this.#clients.get(client);
    if (!own) return ~0;
    let low = 0, high = own.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (own[middle]!.counter <= counter) low = middle;
      else high = middle - 1;
    }
    const { counter: first, length, index, shown } = own[low]!;
    if (counter < first || counter >= first + length) return ~0;
    return shown ? index + counter - first : ~index;
  }
}

const none = (): never => {
  throw new RangeError('There is no such row or column');
};

function lastWhere(count: number, isBefore: (index: number) => boolean): number {
  let low = 0, high = count;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (isBefore(middle)) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

const axes = new WeakMap<Sequence<unknown>, { readonly revision: number; readonly axis: Axis }>();

export function axisOf(sequence: Sequence<unknown>): Axis {
  let known = axes.get(sequence);
  if (known?.revision !== sequence.revision) axes.set(sequence, (known = { revision: sequence.revision, axis: new Axis(sequence) }));
  return known.axis;
}
