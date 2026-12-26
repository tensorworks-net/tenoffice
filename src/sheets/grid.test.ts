import { expect, test } from 'vitest';
import { equal } from '../core/equal.ts';
import { EMPTY_GRID, Grid, gridFrom, gridOf, GridBuilder, MAX_COLUMNS, MAX_ROWS, type GridEdit } from './grid.ts';
import type { Cell } from './model.ts';

const cell = (value: number): Cell => ({ value });
const values = (grid: Grid, range?: Parameters<Grid['cells']>[0]) => [...grid.cells(range)].map(([row, column, { value }]) => [row, column, value]);
const square = (size: number) => gridOf({ cells: Array.from({ length: size * size }, (_, i) => [Math.floor(i / size), i % size, cell(i)] as const) });

test('cells are found where they were put, whatever the order', () => {
  const grid = gridOf({ cells: [[5, 3, cell(1)], [0, 9, cell(2)], [5, 1, cell(3)], [5, 3, cell(4)]] });
  expect(values(grid)).toEqual([[0, 9, 2], [5, 1, 3], [5, 3, 4]]);
  expect(grid.cell(5, 3)).toEqual(cell(4));
  expect(grid.cell(5, 2)).toBeUndefined();
  expect(grid.used).toEqual({ top: 0, left: 1, bottom: 5, right: 9 });
});

test('an edit leaves the old grid as it was, and what it did not touch the same', () => {
  const before = square(20), after = before.edited({ cells: [[3, 3, cell(-1)], [4, 4, null]] });
  expect(before.cell(3, 3)).toEqual(cell(63));
  expect(after.cell(3, 3)).toEqual(cell(-1));
  expect(after.cell(4, 4)).toBeUndefined();
  expect(after.cell(9, 9)).toEqual(before.cell(9, 9));
});

test('a range is read in order and only as far as it goes', () => {
  expect(values(square(600), { top: 254, left: 598, bottom: 257, right: 700 }).map(([row, column]) => [row, column]))
    .toEqual([254, 255, 256, 257].flatMap((row) => [[row, 598], [row, 599]]));
});

test('inserted rows and columns move what is after them, sizes too', () => {
  const grid = gridOf({ cells: [[1, 1, cell(1)], [2, 2, cell(2)]], rows: [[1, 2, { height: 30 }]], columns: [[2, 1, { width: 5 }]] });
  const rows = grid.edited({ insert: 'rows', at: 2, count: 3 });
  expect(values(rows)).toEqual([[1, 1, 1], [5, 2, 2]]);
  expect([...rows.rows()]).toEqual([[1, 1, { height: 30 }], [5, 1, { height: 30 }]]);
  const columns = grid.edited({ insert: 'columns', at: 2, count: 1 });
  expect(values(columns)).toEqual([[1, 1, 1], [2, 3, 2]]);
  expect([...columns.columns()]).toEqual([[3, 1, { width: 5 }]]);
});

test('deleting what was inserted gives the same grid', () => {
  const grid = square(30);
  for (const what of ['rows', 'columns'] as const) {
    expect(grid.edited({ insert: what, at: 7, count: 400 }).edited({ delete: what, at: 7, count: 400 }).equals(grid)).toBe(true);
  }
});

test('what is pushed past the edge of the sheet is gone', () => {
  const grid = gridOf({ cells: [[MAX_ROWS - 1, MAX_COLUMNS - 1, cell(1)], [0, 0, cell(2)]] });
  expect(values(grid.edited({ insert: 'rows', at: 5, count: 1 }))).toEqual([[0, 0, 2]]);
  expect(values(grid.edited({ insert: 'columns', at: 5, count: 1 }))).toEqual([[0, 0, 2]]);
});

test('properties of rows are set together and taken away with null', () => {
  const grid = EMPTY_GRID.edited({ rows: { height: 20, hidden: true }, at: 0, count: 10 }).edited({ rows: { hidden: null }, at: 4, count: 2 });
  expect([...grid.rows()]).toEqual([[0, 4, { height: 20, hidden: true }], [4, 2, { height: 20 }], [6, 4, { height: 20, hidden: true }]]);
  expect([...grid.edited({ rows: { hidden: true }, at: 4, count: 2 }).rows()]).toEqual([[0, 10, { height: 20, hidden: true }]]);
});

test('a cell with nothing in it is no cell', () => {
  expect(gridOf({ cells: [[0, 0, {}]] }).used).toBeUndefined();
  expect(square(2).edited({ cells: [[1, 1, {}]] }).cell(1, 1)).toBeUndefined();
});

test('is another with a cell more, wherever that is', () => {
  const grid = gridOf({ cells: [[5000, 1, { value: 1 }]] });
  for (const row of [0, 4999, 5000, 5001, 90_000]) {
    const more = grid.edited({ cells: [[row, 2, { value: 2 }]] });
    expect([grid.equals(more), more.equals(grid), more.edited({ cells: [[row, 2, null]] }).equals(grid)], `row ${row}`).toEqual([false, false, true]);
  }
});

test('a grid survives being plain data', () => {
  const grid = gridOf({ cells: [[3, 4, { formula: 'A1' }]], rows: [[0, 9, { level: 1 }]], columns: [[1, 2, { width: 9 }]] });
  expect(gridOf(JSON.parse(JSON.stringify(grid))).equals(grid)).toBe(true);
});

// Cells of every kind: those of a value, a formula and a format are kept in pieces, others as they are.
const BOLD = { font: { bold: true } }, RED = { number: '0.00' };
const KINDS: readonly ((value: number) => Cell)[] = [
  cell, cell, (value) => ({ value, format: BOLD }), (value) => ({ value: `${value}`, format: value % 2 ? BOLD : RED }), () => ({ format: RED }), () => ({ format: {} }), () => ({ value: '' }),
  (value) => ({ value: value % 2 > 0 }), (value) => ({ formula: `A${value}` }), (value) => ({ value, formula: `A${value}`, format: BOLD }), () => ({ value: { error: '#N/A' }, format: RED }),
  (value) => ({ value, formula: 'A1:A3', array: 'B1:B3', dynamic: true }), (value) => ({ value, table: { range: 'B2:B3', rowInput: 'A1' } }), (value) => ({ value, phonetic: true }),
];

// Random edits, against the plainest thing that does the same.
for (const [name, width, height] of [['as in a table', 40, 1500], ['scattered', 3000, 9000]] as const) test(`any sequence of edits does what it does to a map of cells: ${name}`, () => {
  let seed = 7;
  const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
  let grid = EMPTY_GRID, plain = new Map<string, Cell>();
  for (let step = 0; step < 600; step++) {
    const at = random(900), count = 1 + random(random(4) ? 5 : 700), what = random(2) ? 'rows' as const : 'columns' as const;
    const edit: GridEdit = [
      { cells: Array.from({ length: 1 + random(30) }, () => [random(height), random(width), random(4) ? KINDS[random(KINDS.length)]!(random(1e6)) : null] as const) },
      { insert: what, at, count }, { delete: what, at, count },
    ][Math.max(0, random(6) - 3)]!;
    grid = grid.edited(edit);
    if ('cells' in edit) {
      for (const [row, column, c] of edit.cells) c ? plain.set(`${row},${column}`, c) : plain.delete(`${row},${column}`);
    } else {
      plain = new Map([...plain].flatMap(([key, value]) => {
        const place = key.split(',').map(Number), axis = what === 'rows' ? 0 : 1, old = place[axis]!;
        if ('delete' in edit && old >= at && old < at + count) return [];
        if (old >= at) place[axis] = old + ('insert' in edit ? count : -count);
        return [[place.join(), value] as const];
      }));
    }
    if (step % 100 !== 99) continue;
    const sorted = [...plain].map(([key, value]) => [...key.split(',').map(Number), value] as [number, number, Cell]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    expect(sorted.length).toBeGreaterThan(50);
    expect([...grid.cells()]).toEqual(sorted);
    expect([...gridOf(grid.toJSON()).cells()]).toEqual(sorted);
    for (const [row, column, value] of sorted) expect(grid.cell(row, column)).toEqual(value);
    const formulas: unknown[] = [];
    grid.eachFormula((row, column, value) => formulas.push([row, column, value]));
    expect(formulas).toEqual(sorted.filter(([, , { formula, array, table }]) => formula !== undefined || array !== undefined || table));
    const { used } = grid, rows = sorted.map(([row]) => row), columns = sorted.map(([, column]) => column);
    expect(used).toEqual({ top: Math.min(...rows), left: Math.min(...columns), bottom: Math.max(...rows), right: Math.max(...columns) });
    for (const [row, column] of sorted) {
      const inRow = sorted.filter(([other]) => other === row).map(([, other]) => other);
      expect(grid.nearest(row, column, 1)).toBe(inRow[inRow.indexOf(column) + 1]);
      expect(grid.nearest(row, column + 1, -1)).toBe(column);
    }
  }
});

test('filling a sheet from the bottom up does not leave a chunk for every row', () => {
  let grid = EMPTY_GRID;
  const start = process.threadCpuUsage();
  for (let row = 20_000; row >= 0; row--) grid = grid.edited({ cells: [[row, 0, cell(row)]] });
  expect(grid.used).toEqual({ top: 0, left: 0, bottom: 20_000, right: 0 });
  expect(process.threadCpuUsage(start).user / 1000).toBeLessThan(2000); // not the time that passes, for others may be at work
});

test('the builder takes a cell again and keeps the last', () => {
  const builder = new GridBuilder();
  for (const value of [1, 2]) builder.cell(0, 0, cell(value));
  expect(values(builder.build())).toEqual([[0, 0, 2]]);
});

test('equal() looks into grids', () => {
  expect(equal({ grid: square(3) }, { grid: square(3) })).toBe(true);
  expect(equal({ grid: square(3) }, { grid: square(3).edited({ cells: [[0, 0, cell(9)]] }) })).toBe(false);
});

test('the next cell in a row is found in both directions', () => {
  const grid = gridOf({ cells: [[7, 2, cell(1)], [7, 9, cell(2)]] });
  expect([5, 2, 9].map((column) => [grid.nearest(7, column, -1), grid.nearest(7, column, 1)])).toEqual([[2, 9], [undefined, 9], [2, undefined]]);
  expect(grid.nearest(8, 5, -1)).toBeUndefined();
});

test('the lists of properties stay when only cells change', () => {
  const grid = gridOf({ rows: [[3, 2, { height: 20 }]] }), edited = grid.edited({ cells: [[0, 0, cell(1)]] });
  expect(edited.rowInfos).toBe(grid.rowInfos);
  expect(edited.edited({ rows: { hidden: true }, at: 3, count: 1 }).rowInfos).not.toBe(grid.rowInfos);
});

test('several stretches of rows at once come to the same as one after the other', () => {
  const grid = gridOf({ rows: [[1, 4, { height: 20 }], [6, 2, { hidden: true, level: 1 }], [20, 5, { hidden: true }]] });
  const stretches = [[0, 2], [3, 1], [5, 2], [7, 1], [10, 0], [22, 9]] as const;
  for (const rows of [{ hidden: true }, { hidden: null }, { height: 20, hidden: null }]) {
    const oneByOne = stretches.reduce((now, [at, count]) => now.edited({ rows, at, count }), grid);
    expect([...grid.edited({ rows, stretches }).rows()]).toEqual([...oneByOne.rows()]);
  }
  expect(grid.edited({ rows: { hidden: true }, stretches: [] })).toBe(grid);
});

test('rows and columns that come or go at several places are counted before any does', () => {
  const grid = gridOf({
    cells: Array.from({ length: 12 }, (_, i) => [i, i, cell(i)] as const), rows: [[4, 3, { height: 20 }]], columns: [[2, 1, { width: 9 }]],
  });
  for (const what of ['rows', 'columns'] as const) {
    for (const stretches of [[[1, 2], [4, 1], [9, 5]], [[0, 1], [1, 1]]] as const) {
      for (const edit of [{ insert: what }, { delete: what }]) {
        const oneByOne = stretches.reduceRight((now, [at, count]) => now.edited({ ...edit, at, count }), grid);
        expect(grid.edited({ ...edit, stretches }).toJSON()).toEqual(oneByOne.toJSON());
      }
    }
  }
  expect(values(grid.edited({ delete: 'rows', stretches: [[0, 10], [11, 1]] }))).toEqual([[0, 10, 10]]);
});

test('goes through the formulas that say which cells they fill, where they are after an edit too', () => {
  const spill = { formula: 'A1:A3', array: 'C2:C4', dynamic: true }, table = { value: 5, table: { range: 'E1:E2', row: 'A1' } };
  const grid = gridOf({ cells: [[0, 0, { formula: '1' }], [1, 2, spill], [2000, 4, table]] });
  const filling = (one: Grid): unknown[] => {
    const found: unknown[] = [];
    one.eachFilling((row, column, cell) => found.push([row, column, cell]));
    return found;
  };
  expect(filling(grid)).toEqual([[1, 2, spill], [2000, 4, table]]);
  expect(filling(grid.edited({ insert: 'rows', at: 1, count: 3 }))).toEqual([[4, 2, spill], [2003, 4, table]]);
  expect(filling(grid.edited({ cells: [[1, 2, { value: 1 }], [5, 2, spill]] }))).toEqual([[5, 2, spill], [2000, 4, table]]);
});

test('goes through the cells with formulas, where they are after an edit too', () => {
  const formula = (text: string) => ({ formula: text }), seen = (grid: Grid): unknown[] => {
    const all: unknown[] = [];
    grid.eachFormula((row, column, { formula: text }) => all.push([row, column, text]));
    return all;
  };
  const grid = gridOf({ cells: [[0, 0, cell(1)], [0, 3, formula('a')], [900, 1, formula('b')], [901, 1, cell(2)]] });
  expect(seen(grid)).toEqual([[0, 3, 'a'], [900, 1, 'b']]);
  expect(seen(grid.edited({ insert: 'rows', at: 5, count: 2 }).edited({ delete: 'columns', at: 0, count: 1 }))).toEqual([[0, 2, 'a'], [902, 0, 'b']]);
  expect(seen(grid.edited({ cells: [[0, 3, cell(1)], [901, 1, formula('c')]] }))).toEqual([[900, 1, 'b'], [901, 1, 'c']]);
});

test('a grid comes back from a worker as it was, and can be edited there', () => {
  const format = { numberFormat: '0.00' } as Cell['format'];
  const cells = Array.from({ length: 700 }, (_, row) => [[row, 1, { value: row, format }], [row, 4, { formula: `B${row + 1}`, ...(row % 9 && { format }) }], [row, 7, { value: 'x', array: 'H1:H2' }]] as const).flat();
  const grid = gridOf({ cells: cells as never, rows: [[3, 2, { height: 20 }]], columns: [[1, 1, { width: 9 }]] }).edited({ delete: 'rows', at: 5, count: 3 });
  const copy = gridFrom(structuredClone(grid.lists));
  expect(copy.equals(grid)).toBe(true);
  expect(copy.used).toEqual(grid.used);
  const edit: GridEdit = { cells: [[4, 1, null], [300, 4, cell(1)], [900, 9, cell(2)]] };
  expect(copy.edited(edit).toJSON()).toEqual(grid.edited(edit).toJSON());
  expect(grid.cell(4, 1)).toBeDefined();
});

test('all cells can be scanned without making an object for each', () => {
  const format = { numberFormat: '0.00' } as Cell['format'], seen: unknown[][] = [];
  gridOf({ cells: [[0, 0, cell(1)], [0, 3, { formula: 'a', format }], [900, 1, cell(2)]] }).scan((...given) => { seen.push(given); });
  expect(seen).toEqual([[0, 0, 1, undefined, undefined], [0, 3, undefined, format, 'a'], [900, 1, 2, undefined, undefined]]);
});
