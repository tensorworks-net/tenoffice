// How long editing takes in large documents: ./dev light node test/edit.speed.ts [part of a name…]
// Several runs of each, and of these the median by the clock and by the processor, for the server has other things to do as
// well: how many, it says at the end. For a number to rely on, name one: then nothing else has happened in the process.
import { availableParallelism, loadavg } from 'node:os';
import { applyAll, type Op } from '../src/core/document/op.ts';
import { decodeChanges, encodeChanges } from '../src/core/edit/binary/index.ts';
import type { Change } from '../src/core/edit/change.ts';
import { Replica } from '../src/core/edit/replica.ts';
import { compare } from '../src/core/edit/versions.ts';
import { paragraph, plainText, richText } from '../src/core/text/text.ts';
import { filterColumn, select, SharedWorkbook } from '../src/sheets/edit/index.ts';
import { workbook } from '../src/sheets/edit/testing.ts';
import { tokenize } from '../src/sheets/formula/tokens.ts';
import { gridOf, type GridEdit } from '../src/sheets/grid.ts';
import type { Cell, Workbook } from '../src/sheets/model.ts';
import { shiftReferences } from '../src/sheets/shift.ts';

const wanted = process.argv.slice(2), runs = Number(process.env.RUNS ?? 7);
// What `prepare` takes is not counted. `run` returns how many things it did.
function measure<T>(name: string, prepare: () => T, run: (given: T) => number | void): void {
  if (wanted.length && !wanted.some((part) => name.includes(part))) return;
  const clock: number[] = [], processor: number[] = [];
  let count = 1;
  for (let i = 0; i < runs; i++) {
    const given = prepare(), start = process.threadCpuUsage(), begin = performance.now();
    count = run(given) ?? 1;
    const { user, system } = process.threadCpuUsage(start);
    clock.push(performance.now() - begin);
    processor.push((user + system) / 1000);
  }
  const [real, time] = [clock, processor].map((times) => times.sort((a, b) => a - b)[runs >> 1]!) as [number, number];
  console.log(`${name.padEnd(66)} ${real.toFixed(1).padStart(9)} ms ${time.toFixed(1).padStart(9)} ms of the processor` +
    (count > 1 ? `   ${((time / count) * 1000).toFixed(1).padStart(8)} µs each` : ''));
}
process.once('exit', () => console.log(`Load of the server: ${loadavg().map((load) => load.toFixed(1)).join(', ')} on ${availableParallelism()} processors`));

// ---- text: 500 pages of 20 paragraphs of 150 characters ----

const LINE = 'The quick brown fox jumps over the lazy dog and runs into the wood, '.repeat(3).slice(0, 150);
const pages = () => ({ body: richText(Array.from({ length: 10_000 }, () => paragraph(LINE))) });
const body = (...delta: object[]): Op => ({ path: ['body'], delta: delta as never });

measure('typing 1,000 characters into 500 pages', () => new Replica(pages(), 1), (me) => {
  for (let i = 0; i < 1000; i++) me.commit([body({ retain: 750_000 + i }, { insert: 'x' })]);
  return 1000;
});

measure('replacing 10,000 matches in one operation, and undoing it', () => new Replica(pages(), 1), (me) => {
  const delta: object[] = [];
  for (let i = 0; i < 10_000; i++) delta.push({ retain: 4 }, { delete: 5 }, { insert: 'slow' }, { retain: 142 });
  me.commit([body(...delta)]);
  if (!plainText(me.document.body).startsWith('The slow brown')) throw new Error('not replaced');
  me.toggle([[me.client, 1, 1]], true);
});

// Ten people who type 10,000 characters each, in ten places.
function crowd(): Change[] {
  const changes: Change[] = [];
  for (let client = 1; client <= 10; client++) {
    for (let i = 0; i < 10_000; i++) {
      const at = client * 100_000;
      changes.push({ client, seq: i + 1, after: {}, ops: [{ object: '/body', after: i ? [client, i] : [0, at - 1], before: [0, at], write: [{ insert: 'x' }] }] });
    }
  }
  return changes;
}

measure('merging 100,000 letters that came one by one', crowd, (changes) => void new Replica(pages(), 99).merge(changes));
measure('merging 1,000 changes, one by one', () => ({ me: new Replica(pages(), 99), changes: crowd().slice(0, 1000) }), ({ me, changes }) => {
  for (const change of changes) me.merge([change]);
  return changes.length;
});
measure('two people typing 2,000 letters each, who hear of every one', () => [new Replica(pages(), 1), new Replica(pages(), 2)] as const, ([ann, bob]) => {
  for (let i = 0; i < 2000; i++) {
    bob.merge(ann.commit([body({ retain: 500_000 + i }, { insert: 'x' })]).changes);
    ann.merge(bob.commit([body({ retain: 1_000_001 + 2 * i }, { insert: 'y' })]).changes);
  }
  return 4000;
});

// The same as a history: each letter knows one more of the other's. Stretches have a thousand letters at most.
function conversation(letters: number): Change[] {
  const changes: Change[] = [];
  for (let i = 0; i < letters; i += 1000) for (const client of [1, 2]) {
    const other = 3 - client, at = client * 500_000, knows = i + client - 1; // the first begins
    changes.push({
      client, seq: i + 1, after: knows ? { [other]: knows } : {},
      ops: [{ object: '/body', after: i ? [client, i] : [0, at - 1], before: [0, at], write: [{ insert: 'x' }] }],
      typed: 'x'.repeat(999), heard: Array.from({ length: 999 }, (_, j) => [j, other, knows + j + 1] as const),
    });
  }
  return changes;
}
measure('opening that with 50,000 letters by each', () => encodeChanges(conversation(50_000)), (bytes) => {
  const me = new Replica(pages(), 99), { refused } = me.merge(decodeChanges(bytes));
  if (refused.length || me.incomplete || me.version[2] !== 50_000) throw new Error('not all of it was taken');
  return 100_000;
});
measure('what has changed since its middle, and by whom', () => {
  const me = new Replica(pages(), 99);
  me.merge(conversation(50_000));
  return [me.at({ 1: 25_000, 2: 25_000 }), me] as const;
}, ([then, now]) => {
  if (compare(then, now).length !== 2) throw new Error('two people wrote');
});

// Each letter before the one before it, as when lines are added at the top of a list.
const backwards = (client: number): Change[] => Array.from({ length: 10_000 }, (_, i) =>
  ({ client, seq: i + 1, after: {}, ops: [{ object: '/body', after: [0, 9], before: i ? [client, i] : [0, 10], write: [{ insert: 'x' }] }] }));
measure('merging 20,000 letters that two wrote backwards at the same place', () => [...backwards(1), ...backwards(2)], (changes) => {
  new Replica(pages(), 99).merge(changes);
  return changes.length;
});
measure('writing them', crowd, (changes) => void encodeChanges(changes));
measure('reading them', () => encodeChanges(crowd()), (bytes) => void decodeChanges(bytes));

// ---- workbooks ----

function book(formulas: number): Workbook {
  const cells: [number, number, Cell][] = [];
  for (let i = 0; i < formulas; i++) cells.push([i, 0, { value: i }], [i, 1, { value: i * 2 }], [i, 2, { formula: `A${i + 1}*2+SUM($B$1:B${i + 1})` }]);
  return workbook([{ id: '1', name: 'Data', grid: gridOf({ cells }) }]);
}
function million(): Workbook {
  const cells: [number, number, Cell][] = [];
  for (let row = 0; row < 100_000; row++) for (let column = 0; column < 10; column++) cells.push([row, column, { value: row * column }]);
  return workbook([{ id: '1', name: 'Data', grid: gridOf({ cells }) }]);
}
const grid = (edit: GridEdit): Op => ({ path: ['sheets', 0, 'grid'], edit });
const EDIT = { insert: 'rows', at: 5, count: 1 } as const;

measure('tokenizing 100,000 formulas', () => [...book(100_000).sheets[0]!.grid.cells()], (cells) => {
  for (const [, , { formula }] of cells) if (formula) tokenize(formula);
  return 100_000;
});
measure('inserting a row in a plain workbook with 100,000 formulas', () => book(100_000), (plain) => void applyAll(plain, [grid(EDIT), ...shiftReferences(plain, '1', EDIT)]));
measure('opening a million cells', million, (large) => void new SharedWorkbook(large, 1));
measure('1,000 edits among a million cells', () => new SharedWorkbook(million(), 1), (me) => {
  for (let i = 0; i < 1000; i++) me.commit([grid({ cells: [[i * 97, i % 10, { value: 'x' }]] })]);
  return 1000;
});
measure('1,000 edits among a million cells after a row was inserted', () => {
  const me = new SharedWorkbook(million(), 1);
  me.commit([grid(EDIT)]);
  return me;
}, (me) => {
  for (let i = 0; i < 1000; i++) me.commit([grid({ cells: [[i * 97, i % 10, { formula: `A${i + 1}+1` }]] })]);
  return 1000;
});
measure('someone else inserting a row among a million cells', () => new SharedWorkbook(million(), 1), (me) => void me.commit([grid(EDIT)]));
for (const [name, ops] of [
  ['inserting a row among 100,000 formulas, shared', () => [grid(EDIT)]],
  ['the same as a complete command', (plain: Workbook) => [grid(EDIT), ...shiftReferences(plain, '1', EDIT)]],
] as const) {
  measure(name, () => ({ me: new SharedWorkbook(book(100_000), 1), ops: ops(book(100_000)) }), ({ me, ops }) => {
    const sent = me.commit(ops).changes.flatMap((change) => change.ops);
    if (sent.length !== 1) throw new Error(`${sent.length} operations are sent`);
  });
}
measure('a second row among 100,000 formulas', () => {
  const me = new SharedWorkbook(book(100_000), 1);
  me.commit([grid(EDIT)]);
  return me;
}, (me) => void me.commit([grid(EDIT)]));

// ---- a filter over 100,000 rows, of which it hides every other one ----

const list = (): Workbook => {
  const cells: [number, number, Cell][] = [[0, 0, { value: 'Area' }], [0, 1, { value: 'Amount' }]];
  for (let row = 1; row <= 100_000; row++) cells.push([row, 0, { value: row % 2 ? 'east' : 'west' }], [row, 1, { value: row }]);
  return workbook([{ id: '1', name: 'Data', grid: gridOf({ cells }), filter: { range: 'A1:B100001' } }]);
};
const AREA = { type: 'values', values: ['east'] } as const, here = select(0, 'A1');
measure('finding out what a filter over 100,000 rows hides', list, (plain) => void filterColumn(plain, here, 0, AREA));
measure('a filter over 100,000 rows, shared', () => {
  const plain = list();
  return { me: new SharedWorkbook(plain, 1), ops: filterColumn(plain, here, 0, AREA).ops };
}, ({ me, ops }) => void me.commit(ops));
measure('undoing a filter over 100,000 rows', () => {
  const plain = list(), me = new SharedWorkbook(plain, 1);
  me.commit(filterColumn(plain, here, 0, AREA).ops);
  return me;
}, (me) => void me.toggle([[1, 1, 1]], true));
measure('somebody else hears of a filter over 100,000 rows', () => {
  const plain = list();
  return { you: new SharedWorkbook(plain, 2), changes: new SharedWorkbook(plain, 1).commit(filterColumn(plain, here, 0, AREA).ops).changes };
}, ({ you, changes }) => void you.merge(changes));
measure('undoing a row among 100,000 formulas', () => {
  const me = new SharedWorkbook(book(100_000), 1);
  me.commit([grid(EDIT)]);
  return me;
}, (me) => void me.toggle([[1, 1, 1]], true));
