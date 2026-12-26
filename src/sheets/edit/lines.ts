// Rows and columns, for commands that treat both alike.
import type { Op } from '../../core/document/op.ts';
import { MAX_COLUMNS, MAX_ROWS, whereOf, type CellRange, type Grid, type GridEdit } from '../grid.ts';
import type { ColumnInfo, RowInfo, Sheet } from '../model.ts';
import { cut, type Stretches } from '../stretches.ts';

export type Axis = 'rows' | 'columns';
export type Lines = readonly [first: number, last: number];

export const linesOf = (axis: Axis, { top, left, bottom, right }: CellRange): Lines => (axis === 'rows' ? [top, bottom] : [left, right]);
export const limitOf = (axis: Axis): number => (axis === 'rows' ? MAX_ROWS : MAX_COLUMNS);
export const wholeLines = (axis: Axis, first: number, last: number): CellRange =>
  (axis === 'rows'
    ? { top: first, bottom: last, left: 0, right: MAX_COLUMNS - 1 }
    : { left: first, right: last, top: 0, bottom: MAX_ROWS - 1 });

// The rows or columns that some ranges reach over, each once, from the first on.
export function linesIn(axis: Axis, ranges: readonly CellRange[]): Lines[] {
  const result: [number, number][] = [];
  for (const [first, last] of ranges.map((range) => linesOf(axis, range)).sort((a, b) => a[0] - b[0])) {
    const before = result.at(-1);
    if (before && first <= before[1] + 1) before[1] = Math.max(before[1], last);
    else result.push([first, last]);
  }
  return result;
}

export const infoAt = (grid: Grid, axis: Axis, at: number): RowInfo & ColumnInfo | undefined =>
  (axis === 'rows' ? grid.row(at) : grid.column(at));

// What says of a line that it is not hidden. Where a sheet hides all rows that it says nothing of, it has to be said.
export const seenAs = ({ defaults }: Pick<Sheet, 'defaults'>, axis: Axis): false | null =>
  (axis === 'rows' && defaults?.zeroHeight ? false : null);

// The stretches from one line to another that have the same properties, also those that have none.
export function* stretches(
  grid: Grid, axis: Axis, [first, last]: Lines,
): Generator<{ readonly from: number; readonly to: number; readonly info: RowInfo & ColumnInfo }> {
  let from = first;
  const infos: Stretches<RowInfo & ColumnInfo> = axis === 'rows' ? grid.rowInfos : grid.columnInfos;
  for (const { at, count, info } of cut(infos, first, last + 1)) {
    if (at > from) yield { from, to: at - 1, info: {} };
    yield { from: at, to: at + count - 1, info };
    from = at + count;
  }
  if (from <= last) yield { from, to: last, info: {} };
}

type Change = { readonly [K in keyof (RowInfo & ColumnInfo)]?: (RowInfo & ColumnInfo)[K] | null };

// Gives lines other properties, each as `change` says. Those that have them already are left out. The lines are in order
// and apart, as linesIn gives them.
export function changeLines(
  index: number, grid: Grid, axis: Axis, lines: Iterable<Lines>, change: (info: RowInfo & ColumnInfo, of: Lines) => Change,
): Op[] {
  const edits = new LineEdits(axis);
  for (const of of lines) for (const { from, to, info } of stretches(grid, axis, of)) {
    const isNew = ([key, value]: [string, unknown]): boolean => (value ?? undefined) !== info[key as keyof typeof info];
    edits.add(from, to - from + 1, Object.fromEntries(Object.entries(change(info, of)).filter(isNew)));
  }
  return edits.ops(index);
}

interface Same {
  readonly change: object;
  readonly stretches: [at: number, count: number][];
}

// Collects what rows or columns get, from the first to the last. All that get the same do so in one edit.
export class LineEdits {
  readonly #axis: Axis;
  readonly #byChange = new Map<string, Same>();
  #last: Same | undefined;                 // very often it is the same once more

  constructor(axis: Axis) {
    this.#axis = axis;
  }

  add(at: number, count: number, change: object): void {
    let same = this.#last?.change === change ? this.#last : undefined;
    if (!same) {
      const key = JSON.stringify(change);
      if (key === '{}') return;
      same = this.#byChange.get(key) ?? { change, stretches: [] };
      this.#byChange.set(key, same);
      this.#last = same;
    }
    const last = same.stretches.at(-1);
    if (last && last[0] + last[1] === at) last[1] += count;
    else same.stretches.push([at, count]);
  }

  edits(): GridEdit[] {
    return Array.from(this.#byChange.values(), ({ change, stretches }) =>
      (this.#axis === 'rows' ? { rows: change, ...whereOf(stretches) } : { columns: change, ...whereOf(stretches) }));
  }

  ops(index: number): Op[] {
    return this.edits().map((edit) => ({ path: ['sheets', index, 'grid'], edit }));
  }
}
