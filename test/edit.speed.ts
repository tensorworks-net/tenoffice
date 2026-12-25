// How long editing takes in large documents: ./dev node test/edit.speed.ts [name…]
// The time is that of the processor, and the best of several, for the server has other things to do as well.
import { applyAll, type Op } from '../src/core/document/op.ts';
import { decodeChanges, encodeChanges } from '../src/core/edit/binary/index.ts';
import type { Change } from '../src/core/edit/change.ts';
import { Replica } from '../src/core/edit/replica.ts';
import { paragraph, plainText, richText } from '../src/core/text/text.ts';
import { SharedWorkbook } from '../src/sheets/edit/index.ts';
import { workbook } from '../src/sheets/edit/testing.ts';
import { tokenize } from '../src/sheets/formula/tokens.ts';
import { gridOf, type GridEdit } from '../src/sheets/grid.ts';
import type { Cell, Workbook } from '../src/sheets/model.ts';
import { shiftReferences } from '../src/sheets/shift.ts';

const wanted = process.argv.slice(2);
// What `prepare` takes is not counted. `run` returns how many things it did.
function measure<T>(name: string, prepare: () => T, run: (given: T) => number | void): void {
  if (wanted.length && !wanted.some((part) => name.includes(part))) return;
  let time = Infinity, count = 1;
  for (let i = 0; i < 5; i++) {
    const given = prepare(), start = process.threadCpuUsage();
    count = run(given) ?? 1;
    const { user, system } = process.threadCpuUsage(start);
    time = Math.min(time, (user + system) / 1000);
  }
  console.log(`${name.padEnd(66)} ${time.toFixed(1).padStart(9)} ms${count > 1 ? `   ${((time / count) * 1000).toFixed(1).padStart(8)} µs each` : ''}`);
}

// ---- text: 500 pages of 20 paragraphs of 150 characters ----

const LINE = 'The quick brown fox jumps over the lazy dog and runs into the wood, '.repeat(3).slice(0, 150);
const pages = () => ({ body: richText(Array.from({ length: 10_000 }, () => paragraph(LINE))) });
const body = (...delta: object[]): Op => ({ path: ['body'], delta: delta as never });

function typed(count: number, at = 750_000): Replica<ReturnType<typeof pages>> {
  const me = new Replica(pages(), 1);
  for (let i = 0; i < count; i++) me.commit([body({ retain: at + i }, { insert: 'x' })]);
  return me;
}

measure('typing 1,000 characters into 500 pages', () => new Replica(pages(), 1), (me) => {
  for (let i = 0; i < 1000; i++) me.commit([body({ retain: 750_000 + i }, { insert: 'x' })]);
  return 1000;
});

measure('replacing 10,000 matches in one operation, and undoing it', () => new Replica(pages(), 1), (me) => {
  const delta: object[] = [];
  for (let i = 0; i < 10_000; i++) delta.push({ retain: 4 }, { delete: 5 }, { insert: 'slow' }, { retain: 142 });
  me.commit([body(...delta)]);
  if (!plainText(me.document.body).startsWith('The slow brown')) throw new Error('not replaced');
  me.toggle([1], true);
});

// Ten people who type 10,000 characters each, in ten places.
function crowd(): Change[] {
  const changes: Change[] = [];
  for (let client = 1; client <= 10; client++) {
    for (let i = 0; i < 10_000; i++) {
      const at = client * 100_000;
      changes.push({ client, seq: i + 1, start: i + 1, time: i + 1, after: {}, ops: [{ object: '/body', after: i ? [client, i] : [0, at - 1], before: [0, at], write: [{ insert: 'x' }] }] });
    }
  }
  return changes;
}

measure('merging 100,000 changes', crowd, (changes) => void new Replica(pages(), 99).merge(changes));
measure('merging 1,000 changes, one by one', () => ({ me: new Replica(pages(), 99), changes: typed(1000).changes() }), ({ me, changes }) => {
  for (const change of changes) me.merge([change]);
  return changes.length;
});
measure('two people typing 2,000 letters each, who hear of every one', () => [new Replica(pages(), 1), new Replica(pages(), 2)] as const, ([ann, bob]) => {
  for (let i = 0; i < 2000; i++) {
    bob.merge([ann.commit([body({ retain: 500_000 + i }, { insert: 'x' })]).change]);
    ann.merge([bob.commit([body({ retain: 1_000_001 + 2 * i }, { insert: 'y' })]).change]);
  }
  return 4000;
});

// Each letter before the one before it, as when lines are added at the top of a list.
const backwards = (client: number): Change[] => Array.from({ length: 10_000 }, (_, i) =>
  ({ client, seq: i + 1, start: i + 1, time: i + 1, after: {}, ops: [{ object: '/body', after: [0, 9], before: i ? [client, i] : [0, 10], write: [{ insert: 'x' }] }] }));
measure('merging 20,000 letters that two wrote backwards at the same place', () => [...backwards(1), ...backwards(2)], (changes) => {
  new Replica(pages(), 99).merge(changes);
  return changes.length;
});
measure('writing 100,000 changes', crowd, (changes) => void encodeChanges(changes));
measure('reading 100,000 changes', () => encodeChanges(crowd()), (bytes) => void decodeChanges(bytes));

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
    const { change } = me.commit(ops);
    if (change.ops.length !== 1) throw new Error(`${change.ops.length} operations are sent`);
  });
}
measure('a second row among 100,000 formulas', () => {
  const me = new SharedWorkbook(book(100_000), 1);
  me.commit([grid(EDIT)]);
  return me;
}, (me) => void me.commit([grid(EDIT)]));
