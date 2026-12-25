// Two versions of a table put together, by rows, columns and cells.
import { align, pairAlike } from '../../../core/text/edit/index.ts';
import { richText } from '../../../core/text/text.ts';
import type { Table, TableCell, TableRow } from '../../model.ts';
import { gridCells } from '../../layout/grid.ts';
import { changed, mergeTexts, type Merger } from './merge.ts';
import { cellKey, cellShape, likeness, rowKey, wordsOf, type Tokenizer } from './tokens.ts';

const ALIKE = 0.4;                         // so much of their words two have to have in common to be versions of the same
type Pairs = readonly (readonly [number, number])[];

// Every row has a cell for every column.
const isPlain = ({ columns, rows }: Table): boolean =>
  rows.every(({ props, cells }) => !props.columnsBefore && !props.columnsAfter && cells.length === columns.length && cells.every(({ props }) => cellShape(props) === '1'));

const known = new WeakMap<object, ReadonlyMap<number, number>>();
function wordsIn(part: TableRow | Table, tokenizer: Tokenizer): ReadonlyMap<number, number> {
  let words = known.get(part);
  if (!words) known.set(part, (words = wordsOf(('rows' in part ? part.rows : [part]).flatMap(({ cells }) => cells.map(({ content }) => content)), tokenizer)));
  return words;
}

// 0 if they are not to be compared: too different, or with other columns and cells that span them.
export function tableLikeness(a: Table, b: Table, tokenizer: Tokenizer): number {
  if (a.columns.length !== b.columns.length && !(isPlain(a) && isPlain(b))) return 0;
  const alike = likeness(wordsIn(a, tokenizer), wordsIn(b, tokenizer));
  return alike >= ALIKE ? alike : 0;
}

export function mergeTables(merger: Merger, a: Table, b: Table): Table {
  const { revision } = merger, rows: TableRow[] = [], order = rowsInOrder(a, b, merger.tokenizer);
  const columns = a.columns.length === b.columns.length && !(isPlain(a) && isPlain(b)) ? undefined : inOrder(columnPairs(a, b, merger.tokenizer), a.columns.length, b.columns.length);
  const empty = { props: {}, content: richText() };
  // A row that only one of them has gets a cell for the columns that only the other has.
  const inAll = (row: TableRow, side: 0 | 1, revised: TableCell['props']): readonly TableCell[] =>
    columns?.map((pair) => (pair[side] < 0 ? { ...empty, props: revised } : row.cells[pair[side]]!)) ?? row.cells;
  for (const [i, j] of order) {
    const before = a.rows[i], after = b.rows[j];
    if (!before) rows.push({ props: { ...after!.props, inserted: revision }, cells: inAll(after!, 1, { deleted: revision }) });
    else if (!after) rows.push({ props: { ...before.props, deleted: revision }, cells: inAll(before, 0, { inserted: revision }) });
    else {
      const cells = (columns ?? after.cells.map((_, c) => [c, c] as const)).map(([c, d]): TableCell => {
        const old = before.cells[c], now = after.cells[d];
        if (!old) return { ...now!, props: { ...now!.props, inserted: revision } };
        if (!now) return { ...old, props: { ...old.props, deleted: revision } };
        return { props: changed(merger, old.props, now.props), content: mergeTexts(merger, old.content, now.content) };
      });
      rows.push({ props: changed(merger, before.props, after.props), cells });
    }
  }
  return { ...b, props: changed(merger, a.props, b.props), columns: columns?.map(([c, d]) => b.columns[d] ?? a.columns[c]!) ?? b.columns, rows };
}

// Rows that are joined by cells over several of them stay together: what goes or comes in between may not have these cells.
function rowsInOrder(a: Table, b: Table, tokenizer: Tokenizer): Pairs {
  let pairs = rowPairs(a, b, tokenizer);
  const [ours, theirs] = [a, b].map(groups);
  for (;;) {
    const order = inOrder(pairs, a.rows.length, b.rows.length), rows = order.map(([i, j]) => b.rows[j] ?? a.rows[i]!), grid = gridCells({ ...b, rows });
    const broken = order.filter((_, r) => rows[r]!.cells.some(({ props }, c) => props.merge === 'continue' && grid[r]![c]!.rows));
    const gone = [new Set(broken.map(([i]) => ours![i])), new Set(broken.map(([, j]) => theirs![j]))], left = pairs.filter(([i, j]) => !gone[0]!.has(ours![i]) && !gone[1]!.has(theirs![j]));
    if (left.length === pairs.length) return order;
    pairs = left;
  }
}

// For each row a number that those have as well that are joined to it.
function groups({ rows }: Table): number[] {
  let group = 0;
  return rows.map(({ cells }) => (cells.some(({ props }) => props.merge === 'continue') ? group : ++group));
}

// Pairs with those between them that have none: [2, -1] is only in the first, [-1, 3] only in the second.
function inOrder(pairs: Pairs, count: number, others: number): Pairs {
  const result: (readonly [number, number])[] = [];
  let i = 0, j = 0;
  for (const [one, other] of [...pairs, [count, others] as const]) {
    while (i < one) result.push([i++, -1]);
    while (j < other) result.push([-1, j++]);
    if (one < count) result.push([i++, j++]);
  }
  return result;
}

// Those that are the same by a number, and between them those that are alike.
function pairUp(a: readonly number[], b: readonly number[], between: (from: number, to: number, start: number, end: number) => Pairs): Pairs {
  const pairs: (readonly [number, number])[] = [];
  let from = 0, start = 0;
  const fill = (to: number, end: number): void => { if (from < to && start < end) pairs.push(...between(from, to, start, end)); };
  for (const [i, j] of align(a, b).entries()) {
    if (j < 0) continue;
    fill(i, j);
    pairs.push([i, j]);
    [from, start] = [i + 1, j + 1];
  }
  fill(a.length, b.length);
  return pairs;
}

function rowPairs(a: Table, b: Table, tokenizer: Tokenizer): Pairs {
  const isFree = isPlain(a) && isPlain(b); // or else cells have to be the same ones
  const shape = ({ props, cells }: TableRow): string => (isFree ? '' : `${props.columnsBefore ?? 0} ${cells.map(({ props }) => cellShape(props)).join()}`);
  const pairAny = (from: number, to: number, start: number, end: number): Pairs => pairAlike(to - from, end - start, (i, j) => {
    const [one, other] = [a.rows[from + i]!, b.rows[start + j]!];
    if (shape(one) !== shape(other)) return 0;
    const alike = likeness(wordsIn(one, tokenizer), wordsIn(other, tokenizer));
    return alike >= ALIKE ? alike : 0;
  }).map(([i, j]) => [from + i, start + j] as const);
  const whole = (row: TableRow): number => tokenizer.number(`\0row ${isFree ? row.cells.map((cell) => cellKey(cell, tokenizer)).join() : rowKey(row, tokenizer)}`);
  // Of rows that are not the same the first cell often is, which has what the row is about.
  const about = (row: TableRow): number => {
    const first = row.cells.find(({ content }) => wordsOf([content], tokenizer).size);
    return first ? tokenizer.number(`\0about ${cellKey(first, tokenizer)} ${shape(row)}`) : tokenizer.unlikeAny();
  };
  return pairUp(a.rows.map(whole), b.rows.map(whole), (from, to, start, end) =>
    pairUp(a.rows.slice(from, to).map(about), b.rows.slice(start, end).map(about), (i, k, j, l) => pairAny(from + i, from + k, start + j, start + l).map(([one, other]) => [one - from, other - start] as const))
      .map(([i, j]) => [from + i, start + j] as const));
}

function columnPairs(a: Table, b: Table, tokenizer: Tokenizer): Pairs {
  if (a.columns.length === b.columns.length) return a.columns.map((_, i) => [i, i] as const);
  const wordsOfColumns = (table: Table): ReadonlyMap<number, number>[] => table.columns.map((_, i) => wordsOf(table.rows.map(({ cells }) => cells[i]!.content), tokenizer));
  const [ours, theirs] = [wordsOfColumns(a), wordsOfColumns(b)];
  // Empty ones are as good as any others, but not better than those with something in them.
  return pairAlike(a.columns.length, b.columns.length, (i, j) => {
    const alike = likeness(ours[i]!, theirs[j]!);
    return alike < ALIKE ? 0 : ours[i]!.size ? alike : 0.1;
  });
}
