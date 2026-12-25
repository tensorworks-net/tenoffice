// Any pivot table of any data: made, changed, refreshed, written and read. Whatever it looks like, its total is that of the
// data, a refresh without a change changes nothing, and a file gives it back.
// FUZZ says how many, SEED from which on.
import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { random, type Dice } from '../../core/edit/testing.ts';
import { select } from '../edit/selection.ts';
import { createWorkbook, read, write, type PivotFunction, type PivotValue, type Workbook } from '../index.ts';
import { cellName, parseRange } from '../refs.ts';
import type { NewPivot, PivotItemOf, PivotLevel, PivotMeasure } from './create.ts';
import { changePivot, createPivot, refreshPivot } from './edit.ts';
import { itemKey, VALUES } from './values.ts';

const RUNS = Number(process.env['FUZZ'] ?? 20), FIRST = Number(process.env['SEED'] ?? 1);

const one = <T>(dice: Dice, list: readonly T[]): T => list[dice(list.length)]!;
const some = <T>(dice: Dice, list: readonly T[], most: number): T[] => {
  const rest = [...list], count = dice(most + 1);
  return Array.from({ length: Math.min(count, rest.length) }, () => rest.splice(dice(rest.length), 1)[0]!);
};
const maybe = <T>(dice: Dice, chance: number, value: T): T | undefined => (dice(100) < chance ? value : undefined);

const FIELDS = ['Region', 'Item', 'Date', 'Size', 'Mixed'] as const;
type Field = (typeof FIELDS)[number];
type Value = string | number | boolean | null;
type Row = readonly [region: string | null, item: string, date: Date, size: number, mixed: Value, price: number];

function rowsOf(dice: Dice): Row[] {
  return Array.from({ length: 1 + dice(40) }, (): Row => [
    one(dice, ['North', 'South', 'west', 'West', null]),
    one(dice, ['Tea', 'Coffee', '10', 'a&b<c>', ' space ']),
    new Date(2025 + dice(3), dice(12), 1 + dice(28), one(dice, [0, 0, 13])),
    one(dice, [1, 2, 2.5, -3, 100]),
    one(dice, ['x', 1, true, null, 'TRUE', 0]),
    dice(1000) - 200,
  ]);
}

const valuesOf = (rows: readonly Row[], field: Field) =>
  field === 'Date' ? [] : rows.map((row) => row[FIELDS.indexOf(field)] as Value);
const DATES = [undefined, 'years', ['years', 'months'], ['quarters', 'days'], { by: 'days', step: 30 }] as const;
const STEPS = [undefined, { step: 10 }, { step: 1, start: 0, end: 50 }];

function levelOf(dice: Dice, field: Field, rows: readonly Row[], sums: number): PivotItemOf {
  const group = field === 'Date' ? one(dice, DATES) : field === 'Size' ? one(dice, STEPS) : undefined;
  if (dice(100) < 30 && !group) return field;
  const values = valuesOf(rows, field), hidden = values.length && !group ? some(dice, [...new Set(values)], 2) : [];
  const level: PivotLevel = {
    field, ...(group && { group }),
    ...(dice(100) < 40 && { layout: one(dice, ['outline', 'tabular'] as const) }),
    ...(dice(100) < 30 && { sort: one(dice, ['ascending', 'descending'] as const) }),
    ...(dice(100) < 20 && sums && { sort: 'descending' as const, sortBy: dice(sums) }),
    ...(dice(100) < 30 && hidden.length > 0 && { hidden }),
    ...(dice(100) < 30 && { subtotals: one(dice, [[], ['sum'], ['count', 'max']] as readonly PivotFunction[][]) }),
    ...(dice(100) < 20 && { totalsBelow: true }),
    ...(dice(100) < 20 && { blankLine: true }),
    ...(dice(100) < 20 && { repeat: true }),
    ...(dice(100) < 10 && field !== 'Date' && { showEmpty: true }), // all days in all quarters would be too many
    ...(dice(100) < 20 && values.length && !group && { collapsed: [values[0]!] }),
    ...(dice(100) < 15 && sums && { filters: [{ type: 'count', values: [2], data: 0 }] }),
  };
  return level;
}

const FUNCTIONS = ['sum', 'count', 'average', 'max', 'min', 'countNums', 'stdDevp'] as const;
const SHARES = ['percentOfTotal', 'percentOfRow', 'percentOfCol', 'index', 'percentOfParentRow'] as const;

function wantedOf(dice: Dice, rows: readonly Row[]): Omit<NewPivot, 'source'> {
  const [down, across, pages] = [some(dice, FIELDS, 3), some(dice, FIELDS, 2), some(dice, FIELDS, 2)];
  const used = new Set<Field>(), free = (list: Field[]) => list.filter((name) => !used.has(name) && used.add(name));
  const values = some(dice, FUNCTIONS, 3).map((name): PivotMeasure => {
    const showAs = maybe(dice, 20, one(dice, SHARES));
    return { field: 'Price', function: name, ...(showAs && { showAs }) };
  });
  const level = (field: Field): PivotItemOf => levelOf(dice, field, rows, values.length);
  const names = values.length > 1 && dice(100) < 40 ? [{ values: true } as const] : [], isDown = dice(100) < 50;
  return {
    values,
    rows: [...free(down).map(level), ...(isDown ? names : [])],
    columns: [...free(across).map(level), ...(isDown ? [] : names)],
    pages: free(pages).filter((name) => name !== 'Date').map((field) => ({
      field, ...(field !== 'Size' && dice(100) < 60 && { selected: one(dice, valuesOf(rows, field)) }),
    })),
    options: {
      ...(dice(100) < 20 && { totalRow: false }),
      ...(dice(100) < 20 && { totalColumn: false }),
      ...(dice(100) < 20 && { empty: '-' }),
      ...(dice(100) < 10 && { merged: true }),
      ...(dice(100) < 10 && { headers: false }),
      ...(dice(100) < 20 && { pageWrap: 1 }),
      ...(dice(100) < 10 && { classic: true }),
    },
  };
}

const bookOf = (rows: readonly Row[]): Workbook => createWorkbook({
  sheets: [{ name: 'Pivot' }, { name: 'Data', rows: [{ table: 'Sales', columns: [...FIELDS, 'Price'], rows }] }],
});
const cellsOf = ({ sheets }: Workbook): string[] =>
  [...sheets[0]!.grid.cells()].flatMap(([row, column, { value }]) =>
    value === undefined ? [] : [`${row},${column}: ${JSON.stringify(value)}`],
  );

// The numbers of the table, each counted by itself from the rows of the data.
const COUNTS: Partial<Readonly<Record<PivotFunction, (prices: readonly number[]) => number>>> = {
  sum: (prices) => prices.reduce((sum, price) => sum + price, 0),
  count: (prices) => prices.length,
  countNums: (prices) => prices.length,
  average: (prices) => prices.reduce((sum, price) => sum + price, 0) / prices.length,
  max: (prices) => Math.max(...prices),
  min: (prices) => Math.min(...prices),
};

function checkNumbers({ sheets, pivotCaches = {} }: Workbook, rows: readonly Row[], where: string): number {
  const { grid, pivots } = sheets[0]!, pivot = pivots![0]!;
  const { rowFields = [], columnFields = [], dataFields = [], pageFields = [], body } = pivot;
  const { fields } = pivotCaches[pivot.cache!]!, { top, left } = parseRange(pivot.range)!;
  let compared = 0;
  if (!body) return 0;
  const columnOf = (field: number): number => FIELDS.findIndex((name) => name === fields[field]?.name);
  const isOf = (row: Row, axis: readonly number[], items: readonly PivotValue[] = []): boolean =>
    items.every((item, level) => itemKey(item) === itemKey(row[columnOf(axis[level]!)] as Value));
  const selected = pageFields.flatMap((field) => {
    const item = pivot.fields?.[fields[field]!.name]?.selected;
    return item === undefined ? [] : [{ field, item }];
  });
  const shown = rows.filter((row) => selected.every(({ field, item }) => isOf(row, [field], [item])));
  const [down, across] = [rowFields, columnFields].map((axis) => axis.filter((field) => field !== VALUES)) as [number[], number[]];
  body.rows.forEach((row, i) => {
    const under = shown.filter((record) => isOf(record, down, row.items));
    body.columns.forEach((column, j) => {
      const { value } = grid.cell(top + body.top + i, left + body.left + j) ?? {};
      if (typeof value !== 'number') return;
      const prices = under.filter((record) => isOf(record, across, column.items)).map((record) => record[5]);
      const summary = row.function ?? column.function ?? dataFields[row.data ?? column.data ?? 0]?.function ?? 'sum';
      const right = COUNTS[summary as PivotFunction]?.(prices);
      if (right === undefined) return;
      expect(value, `${cellName(top + body.top + i, left + body.left + j)} of ${where}`).toBeCloseTo(right, 8);
      compared++;
    });
  });
  return compared;
}

// Items are the same in any case, and those that are hidden in any order.
const known = ({ sheets, pivotCaches = {} }: Workbook): unknown => {
  const pivots = sheets[0]!.pivots?.map(({ xml: _, cache: _cache, ...pivot }) => pivot);
  const caches = Object.values(pivotCaches).map(({ xml: _, records: _records, ...cache }) => cache);
  const sorted = (key: string, value: unknown): unknown =>
    (key === 'hidden' || key === 'collapsed') && Array.isArray(value) ? value.map((one) => JSON.stringify(one)).sort() : value;
  return JSON.parse(JSON.stringify({ pivots, caches }, sorted).toLowerCase());
};

// A refresh changes nothing, neither before the table was in a file nor after.
async function check(book: Workbook, where: string): Promise<void> {
  const isStill = (now: Workbook): void => {
    const [corner = ''] = now.sheets[0]!.pivots![0]!.range.split(':'), { ops, problem } = refreshPivot(now, select(0, corner));
    expect(problem, where).toBeUndefined();
    expect(ops.filter((op) => op.path.at(-1) !== 'records'), where).toEqual([]);
  };
  isStill(book);
  const again = await read(await write(book), { name: 'a.xlsx' });
  expect(cellsOf(again), where).toEqual(cellsOf(book));
  expect(known(again), where).toEqual(known(book));
  isStill(again);
}

test(`${RUNS} random pivot tables hold what the data says`, async () => {
  const at = select(0, 'C8');
  let compared = 0;
  // Dates and steps have items that are not in the data; shares and filters are for the tests of each.
  const checkAll = async (book: Workbook, rows: readonly Row[], wanted: Omit<NewPivot, 'source'>, where: string): Promise<void> => {
    if (!/"(?:Date|group|hidden|filters|showAs)"/.test(JSON.stringify(wanted))) compared += checkNumbers(book, rows, where);
    await check(book, where);
  };
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const dice = random(seed), rows = rowsOf(dice), book = bookOf(rows);
    const wanted = wantedOf(dice, rows), where = `seed ${seed} ${JSON.stringify(wanted)}`;
    const { ops, problem } = createPivot(book, at, { source: 'Sales', ...wanted });
    expect(problem, where).toBeUndefined();
    const made = applyAll(book, ops);
    await checkAll(made, rows, wanted, where);

    const change = wantedOf(random(seed + 1_000_000), rows), other = changePivot(made, at, change);
    expect(other.problem, where).toBeUndefined();
    await checkAll(applyAll(made, other.ops), rows, change, `${where}, then ${JSON.stringify(change)}`);
  }
  if (RUNS >= 20) expect(compared).toBeGreaterThan(RUNS); // it did count something
}, 10_000 + 5_000 * RUNS);
