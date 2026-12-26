// Cutting what is done at once into changes that are quickly taken in. A change is all or nothing, and whoever takes it in can do
// nothing else until it is done: a room would keep everybody waiting while somebody pastes 300 pages, and each page while it
// gets them. So whoever makes it makes several, between which others have their turn. All of them are one step to undo.
//
// How long something takes is estimated, and only from what is in it, or the same edit would not always be the same changes.
import type { CarryOp, Change, ChangeOp, ChangeRange, Insertion } from './change.ts';
import type { History } from './history.ts';
import type { Id, IdRange } from './sequence.ts';

// What a change may weigh. A cell is 1, and so many are taken in and passed on in about 10 ms (test/huge.speed.ts).
export const PIECE = 1000;
const LETTERS = 100, THINGS = 10, FORMATTED = 20; // that weigh as much as a cell; and how much it is to format some letters
const CARRIED = 4, WIDEST = 1000;        // so many cells of a row that are carried elsewhere weigh as much; and more are hardly ever filled

// The values in a value: every number, text, list and object.
function thingsIn(value: unknown): number {
  if (typeof value !== 'object' || value === null || value instanceof Uint8Array) return 1;
  let count = 1;
  for (const inner of Array.isArray(value) ? value : Object.values(value)) count += thingsIn(inner);
  return count;
}
const weightOfValue = (value: unknown): number => 1 + thingsIn(value) / THINGS;
const weightOfItem = ({ insert }: Insertion): number => (typeof insert === 'string' ? 1 + insert.length / LETTERS : weightOfValue(insert));
const weightOfRange = ([, , length]: IdRange): number => 1 + length / LETTERS;
type Carried = CarryOp['carry'][number];
// What is to be where it was at first is mostly there already.
const weightOfCarried = ([rows, columns, toRows, toColumns]: Carried): number =>
  (rows[0] === toRows[0] && rows[1] === toRows[1] && columns[0] === toColumns[0] && columns[1] === toColumns[1] ? 1 : rows[2] * rowOf(columns));
const rowOf = ([, , length]: IdRange): number => 1 + Math.min(length, WIDEST) / CARRIED;
const sum = <T>(items: readonly T[], weigh: (item: T) => number): number => items.reduce((sum, item) => sum + weigh(item), 0);

// What it is to undo something is found by looking at what is undone: `undoingsOf`.
export function weightOf(op: ChangeOp): number {
  if ('cells' in op) return op.cells.length;
  if ('carry' in op) return sum(op.carry, weightOfCarried);
  if ('write' in op) return 1 + sum(op.write, weightOfItem);
  if ('insert' in op) return 1 + sum(op.insert, weightOfValue);
  if ('delete' in op) return 1 + sum(op.delete, weightOfRange);
  if ('format' in op) return (op.format.length / 2) * FORMATTED;
  if ('move' in op) return sum(op.move, ([, , length]) => length);
  return 'key' in op ? weightOfValue(op.set) : 1;
}

// The same operation as several, none of which weighs much more than a piece, but for a single thing that is as large as that. What
// it brings in are the elements from `first` on.
export function* piecesOf(op: ChangeOp, [client, counter]: Id, most: number): Generator<ChangeOp> {
  if (weightOf(op) <= most) yield op;
  else if ('cells' in op) for (const cells of parts(op.cells, most, () => 1)) yield { ...op, cells };
  else if ('carry' in op) for (const carry of parts(op.carry.flatMap((some) => fewerRows(some, most)), most, weightOfCarried)) yield { ...op, carry };
  else if ('delete' in op) for (const ranges of parts(op.delete, most, weightOfRange)) yield { ...op, delete: ranges };
  else if ('format' in op) {
    const pairs = Array.from({ length: op.format.length / 2 }, (_, i) => op.format.slice(2 * i, 2 * i + 2));
    for (const some of parts(pairs, most, () => FORMATTED)) yield { ...op, format: some.flat() };
  } else if ('write' in op) {
    let { after } = op;
    for (const write of parts(op.write.flatMap((item) => shorter(item, most)), most, weightOfItem)) {
      yield { ...op, after, write };
      after = [client, (counter += sum(write, ({ insert }) => (typeof insert === 'string' ? insert.length : 1))) - 1];
    }
  } else if ('insert' in op) {
    let { after } = op;
    for (const insert of parts(op.insert, most, weightOfValue)) {
      yield { ...op, after, insert };
      after = [client, (counter += insert.length) - 1];
    }
  } else yield op;
}

// Stretches of items that weigh as much as a piece.
function* parts<T>(items: readonly T[], most: number, weigh: (item: T) => number): Generator<T[]> {
  let part: T[] = [], weight = 0;
  for (const item of items) {
    const own = weigh(item);
    if (part.length && weight + own > most) {
      yield part;
      [part, weight] = [[], 0];
    }
    part.push(item);
    weight += own;
  }
  if (part.length) yield part;
}

// Cells of many rows that are carried elsewhere.
function fewerRows(some: Carried, weight: number): Carried[] {
  const [rows, columns, toRows, toColumns] = some, most = Math.max(Math.floor(weight / rowOf(columns)), 1);
  if (weightOfCarried(some) <= weight) return [some];
  const part = ([client, first, length]: IdRange, from: number): IdRange => [client, first + from, Math.min(most, length - from)];
  return Array.from({ length: Math.ceil(rows[2] / most) }, (_, i) => [part(rows, i * most), columns, part(toRows, i * most), toColumns]);
}

// A very long text in one look. What are two halves of one letter stay together.
function shorter(item: Insertion, weight: number): Insertion[] {
  const { insert } = item, most = Math.ceil((weight / 2) * LETTERS);
  if (typeof insert !== 'string' || insert.length <= most) return [item];
  const all: Insertion[] = [];
  for (let from = 0, to; from < insert.length; from = to) {
    to = Math.min(from + most, insert.length);
    if (/[\uD800-\uDBFF]/.test(insert[to - 1]!) && to < insert.length) to++;
    all.push({ ...item, insert: insert.slice(from, to) });
  }
  return all;
}

// Whether somebody has put into one change what should have been several.
export function isTooMuch({ ops }: Change, history: History): boolean {
  const [op] = ops;
  if (ops.length > 1) return sum(ops, weightOf) > PIECE;
  const pieces = !op ? [] : 'undo' in op ? undoingsOf(op.undo, history, PIECE) : piecesOf(op, [0, 0], PIECE);
  let count = 0;
  for (const _ of pieces) if (++count > 1) return true;
  return false;
}

// Changes to be undone or done again, as far as each piece goes.
export function* undoingsOf(ranges: readonly ChangeRange[], history: History, most: number): Generator<ChangeRange[]> {
  let part: ChangeRange[] = [], weight = 0;
  for (const [client, first, count] of ranges) {
    let from = first;
    for (const { seq, count: length, ops } of history.within([client, first, count])) {
      const own = sum(ops, weightOf) + length / LETTERS;
      if ((part.length || seq > from) && weight + own > most) {
        if (seq > from) part.push([client, from, seq - from]);
        yield part;
        [part, weight, from] = [[], 0, Math.max(seq, first)];
      }
      weight += own;
    }
    part.push([client, from, first + count - from]);
  }
  if (part.length) yield part;
}
