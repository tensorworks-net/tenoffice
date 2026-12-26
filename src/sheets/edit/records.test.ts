// People who sort and move the same rows at the same time, and type in them meanwhile. Each row is a record: what belongs together
// is together afterwards, everything is there, and nothing is there twice.
import { expect, test } from 'vitest';
import type { Op } from '../../core/document/op.ts';
import type { Workbook } from '../model.ts';
import { moveLines, select, SharedWorkbook, sortCells } from './index.ts';
import { random, sheet, workbook, cellsOf, type Dice } from './testing.ts';

const COUNT = 8, KEYS = Array.from({ length: COUNT }, (_, i) => `r${i}`);
// A name, two numbers to sort by, a formula about its own row, and one that somebody has made wrong if it is not about that.
const START = workbook([sheet('S', Object.fromEntries(KEYS.flatMap((key, i) =>
  [[`A${i + 1}`, key], [`B${i + 1}`, (i * 5) % COUNT], [`C${i + 1}`, (i * 3) % COUNT], [`D${i + 1}`, `=B${i + 1}+C${i + 1}`]])))]);
const all = select(0, { top: 0, left: 0, bottom: COUNT - 1, right: 3 });

const recordsIn = (book: Workbook): string[][] => {
  const cells = cellsOf(book.sheets[0]!) as Record<string, unknown>;
  return KEYS.map((_, i) => ['A', 'B', 'C', 'D'].map((column) => String(cells[`${column}${i + 1}`]).replaceAll(String(i + 1), '#')));
};
const sync = (people: readonly SharedWorkbook[]): Workbook => {
  for (const from of people) for (const to of people) if (from !== to) to.merge(JSON.parse(JSON.stringify(from.changes(to.version))));
  for (const person of people) expect(JSON.parse(JSON.stringify(person.document))).toEqual(JSON.parse(JSON.stringify(people[0]!.document)));
  return people[0]!.document;
};
const sort = (book: Workbook, at: number, descending = false): readonly Op[] => sortCells(book, all, [{ at, descending }]).ops;
const enter = (row: number, column: number, value: string): Op => ({ path: ['sheets', 0, 'grid'], edit: { cells: [[row, column, { value }]] } });

function something(book: Workbook, dice: Dice): { readonly ops: readonly Op[]; readonly said?: readonly [key: string, column: number, value: string] } {
  const kind = dice(4), row = dice(COUNT), column = 1 + dice(2), value = `v${dice(1000)}`;
  if (!kind) return { ops: sort(book, 1 + dice(2), !dice(2)) };
  if (kind === 1) return { ops: moveLines(book, select(0, { top: row, bottom: row, left: 0, right: 0 }), 'rows', dice(COUNT + 1)).ops };
  return { ops: [enter(row, column, value)], said: [String(book.sheets[0]!.grid.cell(row, 0)!.value), column, value] };
}

test('records stay whole while several people sort them, move them and change them at the same time', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const dice = random(seed), people = [1, 2, 3].map((client) => new SharedWorkbook(START, client)), said = new Map<string, Set<string>>();
    for (let step = 0; step < 15; step++) {
      const me = people[dice(3)]!, one = something(me.document, dice);
      me.commit(one.ops);
      if (one.said) {
        const [key, column, value] = one.said, name = `${key} ${column}`;
        said.set(name, (said.get(name) ?? new Set()).add(value));
      }
      if (!dice(3)) me.merge(people[dice(3)]!.changes(me.version));
    }
    const records = recordsIn(sync(people)), label = `seed ${seed}: ${JSON.stringify(records)}`;
    expect(records.map(([key]) => key).toSorted(), label).toEqual(KEYS);
    for (const [key, first, second] of records) {
      const i = KEYS.indexOf(key!);
      for (const [column, value, before] of [[1, first, (i * 5) % COUNT], [2, second, (i * 3) % COUNT]] as const) {
        expect([...said.get(`${key} ${column}`) ?? [String(before)]].map((one) => one.replaceAll(/\d/g, '')), label).toContain(value!.replaceAll(/\d|#/g, ''));
      }
    }
  }
});

test('what somebody enters while another one sorts is with its record, and so it is when that is undone', () => {
  const [ann, bob] = [new SharedWorkbook(START, 1), new SharedWorkbook(START, 2)], { changes } = ann.commit(sort(START, 1));
  bob.commit([enter(6, 2, 'mine')]);
  const at = (book: Workbook): unknown => recordsIn(book).find(([key]) => key === 'r6');
  expect(at(sync([ann, bob]))).toEqual(['r6', '6', 'mine', '=B#+C#']);
  ann.toggle(changes.map(({ client, seq }) => [client, seq, 1]), true);
  expect(recordsIn(sync([ann, bob]))[6]).toEqual(['r6', '6', 'mine', '=B#+C#']);
});

test('of two who sort by different columns at the same time one has their way, and no record is lost', () => {
  const [ann, bob] = [new SharedWorkbook(START, 1), new SharedWorkbook(START, 2)];
  ann.commit(sort(START, 1));
  bob.commit(sort(START, 2));
  const records = recordsIn(sync([ann, bob]));
  expect([1, 2].map((column) => JSON.stringify(records) === JSON.stringify(records.toSorted((a, b) => Number(a[column]) - Number(b[column])))).filter(Boolean).length).toBe(1);
  expect(records.map(([key]) => key).toSorted()).toEqual(KEYS);
});
