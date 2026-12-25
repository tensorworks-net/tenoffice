// Most edits change what is in one cell. What has been found out of a long table then holds for the next version of it but for one
// row, and nobody needs to go through thousands of them after every key.
import type { Table, TableRow } from '../model.ts';

export interface Retyped {
  readonly before: Table;                  // an earlier version: all is the same in it but for the contents of the cells
  readonly rows: readonly number[];        // in these rows
}

const LONG = 50, MANY = 20;                // rows: what is shorter is as quickly looked through, and what has changed more is another table
const latest = new WeakMap<TableRow, WeakRef<Table>>(); // the last table seen with a row
const known = new WeakMap<Table, { readonly before: WeakRef<Table>; readonly rows: readonly number[] } | undefined>();

export function retyped(table: Table): Retyped | undefined {
  const { rows } = table;
  if (rows.length < LONG) return undefined;
  if (!known.has(table)) {
    const some = [rows[0]!, rows[rows.length >> 1]!, rows.at(-1)!], ref = new WeakRef(table);
    known.set(table, some.reduce<ReturnType<typeof compare>>((found, row) => found ?? compare(table, latest.get(row)), undefined));
    for (const row of some) latest.set(row, ref);
  }
  const found = known.get(table), before = found?.before.deref();
  return before && { before, rows: found!.rows };
}

function compare(table: Table, ref: WeakRef<Table> | undefined): { before: WeakRef<Table>; rows: readonly number[] } | undefined {
  const before = ref?.deref();
  if (!before || before === table || before.props !== table.props || before.columns !== table.columns || before.rows.length !== table.rows.length) return undefined;
  const rows: number[] = [];
  for (let r = 0; r < table.rows.length; r++) {
    if (before.rows[r] === table.rows[r]) continue;
    if (rows.length === MANY || !sameButText(before.rows[r]!, table.rows[r]!)) return undefined;
    rows.push(r);
  }
  return { before: ref!, rows };
}

const sameButText = (a: TableRow, b: TableRow): boolean => a.props === b.props && a.cells.length === b.cells.length
  && a.cells.every(({ props }, c) => props === b.cells[c]!.props);

// What was made of the rows of the earlier version, with that of the edited ones made anew.
export function withRows<T>(old: readonly T[], rows: readonly number[], make: (row: number) => T): readonly T[] {
  const result = old.slice();
  for (const row of rows) result[row] = make(row);
  return result;
}
