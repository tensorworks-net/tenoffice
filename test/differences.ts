// What differs between two documents, for tests of formats that write what they read.
import { equal } from '../src/core/equal.ts';
import { Grid } from '../src/sheets/grid.ts';
import { cellName } from '../src/sheets/refs.ts';

// Where two values differ: a pattern of the place, without the names and numbers in it, and what is there.
export type Difference = readonly [place: string, values: string];
const NAMED: ReadonlySet<string> = new Set(['cells', 'rowInfos', 'columnInfos', 'styles', 'lists', 'listDefinitions', 'headers', 'comments', 'media', 'fonts', 'parts', 'variables', 'custom']);
export function* differences(a: unknown, b: unknown, path: readonly string[] = [], within = ''): Generator<Difference> {
  if (equal(a, b)) return;
  if (a instanceof Grid && b instanceof Grid) return yield* differences(plain(a), plain(b), path, within);
  const show = (value: unknown): string => (value instanceof Uint8Array ? new TextDecoder().decode(value.subarray(0, 100_000)) : JSON.stringify(value) ?? 'undefined'), [left, right] = [show(a), show(b)];
  let from = 0;
  while (from < left.length && left[from] === right[from]) from++;
  const cut = (text: string): string => (from > 60 ? `…${text.slice(from - 40, from + 120)}` : text.slice(0, 160)), both = `${cut(left)} ≠ ${cut(right)}   [${path.join('.')}]`;
  if (typeof a === 'object' && typeof b === 'object' && a && b && !(a instanceof Uint8Array) && !('equals' in a)) {
    const [one, other] = [a as Record<string, unknown>, b as Record<string, unknown>];
    if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) return yield [`${within}[length ${a.length < b.length ? '+' : '-'}]`, both];
    for (const key of new Set([...Object.keys(one), ...Object.keys(other)])) if (!(key === 'id' && 'frame' in one) && key !== 'shape') yield* differences(one[key], other[key], [...path, key], `${within}.${Array.isArray(a) ? '#' : NAMED.has(path.at(-1) ?? '') ? '*' : key}`);
    return;
  }
  yield [within, both];
}


const plain = (grid: Grid): unknown => ({
  cells: Object.fromEntries([...grid.cells()].map(([row, column, cell]) => [cellName(row, column), cell])),
  rowInfos: Object.fromEntries(grid.rowInfos.map(({ at, count, info }) => [`${at} to ${at + count - 1}`, info])), columnInfos: Object.fromEntries(grid.columnInfos.map(({ at, count, info }) => [`${at} to ${at + count - 1}`, info])),
});
