// The items of the fields of rows, or of columns, that there are in the data: each under those it was found with.
import { MAX_ROWS } from '../grid.ts';

// How the records are divided by a field.
export interface Level {
  readonly codes: Int32Array;              // for each record the item
  readonly rank: ArrayLike<number>;        // for each item its place among the others
  readonly shown: () => readonly number[]; // all items but the hidden ones
  readonly showsAll?: boolean;             // also if there is nothing of them
}

const ROOT = 0;

// A small file can ask for more than any sheet has room for: with their empty items three fields of 2,000 make billions.
export class PivotTooLarge extends RangeError {}

export class PivotTree {
  readonly items: number[] = [-1]; // for each node, of which the first is the root; the others come in the order they are found
  readonly parents: number[] = [-1];
  readonly children: number[][] = [[]];
  readonly leaves: Int32Array; // for each record its innermost node, or -1

  constructor(levels: readonly Level[], count: number, isIn: (record: number) => boolean) {
    const known = levels.map((): Map<number, number> => new Map()),
      sizes = levels.map(({ rank }) => rank.length + 1);
    this.leaves = new Int32Array(count).fill(-1);
    for (let record = 0; record < count; record++) {
      if (!isIn(record)) continue;
      let node = ROOT;
      for (let level = 0; level < levels.length; level++) {
        const item = levels[level]!.codes[record]!,
          key = node * sizes[level]! + item;
        node = known[level]!.get(key) ?? this.#add(known[level]!, key, node, item);
      }
      this.leaves[record] = node;
    }
    // Of an item that there is nothing of, all is shown.
    const found = this.items.length;
    let parents = [ROOT];
    levels.forEach(({ rank, shown, showsAll = false }, level) => {
      for (const node of parents) {
        for (const item of showsAll || node >= found ? shown() : [])
          if (!known[level]!.has(node * sizes[level]! + item)) this.#add(known[level]!, node * sizes[level]! + item, node, item);
        if (this.items.length - found > MAX_ROWS) throw new PivotTooLarge();
        this.children[node]!.sort((a, b) => rank[this.items[a]!]! - rank[this.items[b]!]!);
      }
      parents = parents.flatMap((node) => this.children[node]!);
    });
  }

  #add(known: Map<number, number>, key: number, parent: number, item: number): number {
    const node = this.items.push(item) - 1;
    this.parents.push(parent);
    this.children.push([]);
    this.children[parent]!.push(node);
    known.set(key, node);
    return node;
  }

  // The items on the way to a node, from the outermost on.
  path(node: number): number[] {
    const path: number[] = [];
    for (let at = node; at > ROOT; at = this.parents[at]!) path.unshift(this.items[at]!);
    return path;
  }

  // The node at the end of a way, if there is one.
  find(path: readonly number[]): number | undefined {
    let node: number | undefined = ROOT;
    for (const item of path)
      node = node === undefined ? undefined : this.children[node]!.find((child) => this.items[child] === item);
    return node;
  }

  *level(depth: number): Generator<number> {
    if (depth === 0) yield ROOT;
    else for (const node of this.level(depth - 1)) yield* this.children[node]!;
  }
}
