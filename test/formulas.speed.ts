// How long formulas keep whoever edits a large sheet waiting: ./dev light node test/formulas.speed.ts [part of a name…]
//
// What counts is until the cells in sight show their new values, the longest time in which nothing else can happen, and until all
// is calculated. Times of the processor, the median of several runs; for a number to rely on, name one case.
import { availableParallelism, loadavg } from 'node:os';
import { applyAll, type Op } from '../src/core/document/op.ts';
import { insertLines } from '../src/sheets/edit/structure.ts';
import { select } from '../src/sheets/edit/index.ts';
import { Calculation } from '../src/sheets/formula/calculation.ts';
import { gridOf } from '../src/sheets/grid.ts';
import type { Cell, Workbook } from '../src/sheets/model.ts';
import { workbookOf } from '../src/sheets/formula/testing.ts';

const wanted = process.argv.slice(2), runs = Number(process.env['RUNS'] ?? 5);
const used = (): number => { const { user, system } = process.threadCpuUsage(); return (user + system) / 1000; };

function bookOf(rows: number, formula: (row: number) => readonly string[]): Workbook {
  const cells: [number, number, Cell][] = [];
  for (let r = 0; r < rows; r++) {
    cells.push([r, 0, { value: r % 97 }], [r, 1, { value: r % 89 }]);
    formula(r + 1).forEach((text, i) => cells.push([r, 2 + i, { formula: text }]));
  }
  const book = workbookOf({ Sheet1: {} });
  return { ...book, sheets: [{ ...book.sheets[0]!, grid: gridOf({ cells }) }] };
}

interface Case {
  readonly book: () => Workbook;
  readonly ops: (book: Workbook) => readonly Op[];
  readonly at: readonly [row: number, column: number]; // a cell in sight, with what it shows in the end
  readonly shows: unknown;
}
const typed = (row: number, column: number, value: number): readonly Op[] => [{ path: ['sheets', 0, 'grid'], edit: { cells: [[row, column, { value }]] } }];
const rowAbove = (book: Workbook): readonly Op[] => insertLines(book, select(0, [{ top: 0, left: 0, bottom: 0, right: 0 }]), 'rows').ops;
const HUNDRED = 100_000, MILLION = 1_000_000;
const CASES: Readonly<Record<string, Case>> = {
  'editing a DSUM database in whole columns': {
    book: () => {
      const cells: [number, number, Cell][] = [
        [0, 0, { value: 'Name' }], [0, 1, { value: 'Amount' }], [0, 2, { value: 'Name' }], [1, 2, { value: 'E*' }],
        [0, 3, { formula: 'DSUM(A:B,"Amount",C1:C2)' }],
      ];
      for (let r = 1; r <= 3000; r++) cells.push([r, 0, { value: 'Eva' }], [r, 1, { value: 1 }]);
      const book = workbookOf({ Sheet1: {} });
      return { ...book, sheets: [{ ...book.sheets[0]!, grid: gridOf({ cells }) }] };
    },
    ops: () => typed(1, 1, 5), at: [0, 3], shows: 3004,
  },
  'editing a prime-length FOURIER series': {
    book: () => bookOf(8191, (r) => r === 1 ? ['ROUND(INDEX(FOURIER(A1:A8191,TRUE),1,1),6)'] : []),
    ops: () => typed(0, 0, 5), at: [0, 2], shows: 84 * 97 * 48 + 43 * 42 / 2 + 5,
  },
  'editing a power-of-two FOURIER series': {
    book: () => bookOf(16384, (r) => r === 1 ? ['ROUND(INDEX(FOURIER(A1:A16384,TRUE),1,1),6)'] : []),
    ops: () => typed(0, 0, 5), at: [0, 2], shows: 168 * 97 * 48 + 88 * 87 / 2 + 5,
  },
  'finding seasonality in 20,000 observations': {
    book: () => bookOf(20_000, (r) => r === 1 ? ['FORECAST.ETS.SEASONALITY(A1:A20000,SEQUENCE(20000))'] : []),
    ops: () => typed(0, 0, 5), at: [0, 2], shows: 97,
  },
  'editing inputs to 240 FORECAST.ETS dates': {
    book: () => {
      const cells: [number, number, Cell][] = [];
      for (let i = 0; i < 1000; i++) {
        cells.push([i, 0, { value: i + 1 }], [i, 1, { value: i ? i * 2 + [0, 5, 1, 3][i % 4]! : 9 }]);
        if (i < 240) cells.push([i, 2, { formula: `ROUND(FORECAST.ETS(${1001 + i},B1:B1000,A1:A1000,4),6)` }]);
      }
      return workbookOf([{ name: 'Sheet1', id: '1', grid: gridOf({ cells }) }]);
    },
    ops: () => typed(0, 1, 0), at: [239, 2], shows: 2481,
  },
  'typing in 100,000 repeated FORECAST.ETS samples': {
    book: () => bookOf(HUNDRED, (r) => r === 1 ? ['FORECAST.ETS.STAT(A1:A100000,B1:B100000,8,0)'] : []),
    ops: () => typed(0, 0, 5), at: [0, 2], shows: 1,
  },
  'extending a FORECAST.ETS horizon by ten million steps': {
    book: () => workbookOf({ S: { A1: 10, B1: '=FORECAST.ETS.CONFINT(A1,{1,3,8,4,5},{1,2,3,4,5},0.95,0)>1E6' } }),
    ops: () => typed(0, 0, 10_000_010), at: [0, 1], shows: true,
  },
  'typing among sparse FREQUENCY limits': {
    book: () => workbookOf({ S: { A1: 5, A1000000: 3, B1: 4, B1000000: 9, C1: '=INDEX(FREQUENCY(A1:A1000000,B1:B1000000),1)' } }),
    ops: () => typed(0, 1, 6), at: [0, 2], shows: 2,
  },
  'typing in 100,000 FREQUENCY samples': {
    book: () => bookOf(HUNDRED, (r) => r === 1 ? ['INDEX(FREQUENCY(A1:A100000,{0,25,50,75}),1)'] : []),
    ops: () => typed(0, 0, 5), at: [0, 2], shows: Math.floor((HUNDRED - 1) / 97),
  },
  'typing in a sparse column with exact MATCH': {
    book: () => workbookOf({ S: { A1: 1, A1000000: 4, C1: '=MATCH(7,A1:A1000000,0)' } }),
    ops: () => typed(999999, 0, 7), at: [0, 2], shows: 1_000_000,
  },
  'typing in a million blank criteria': {
    book: () => workbookOf({
      S: { A1000000: 4, B1: 13, B999999: 7, C1: '=SUMIF(A1:A1000000,"",B1)+COUNTBLANK(A1:A1000000)+COUNTIF(A1:A1000000,"")' },
    }),
    ops: () => typed(0, 0, 5), at: [0, 2], shows: 2_000_003,
  },
  'typing in sparse columns of a million rows': {
    book: () => workbookOf({ S: { A1: 4, A1000000: 3, B1: 9, C1: '=SUMPRODUCT(A1:A1000000,B1:B1000000)' } }),
    ops: () => typed(0, 0, 5), at: [0, 2], shows: 45,
  },
  'typing under 3,000 XORs over 30,000 values': {
    book: () => bookOf(30_000, (r) => r <= 3000 ? [`XOR($A$1:$A$30000,B${r})`] : []),
    ops: () => typed(0, 0, 5), at: [0, 2], shows: true,
  },
  'typing above 10,000 running logical tests': {
    book: () => bookOf(10_000, (r) => [`AND(A$1:A${r})`, `OR(A$1:A${r})`, `XOR(A$1:A${r})`]),
    ops: () => typed(0, 0, 5), at: [30, 2], shows: true,
  },
  'typing above 10,000 running counts': {
    book: () => bookOf(10_000, (r) => [`COUNT(A$1:A${r})`, `COUNTA(A$1:A${r})`, `COUNTBLANK(A$1:A${r})`]),
    ops: () => typed(0, 0, 5), at: [30, 2], shows: 31,
  },
  'typing above 10,000 growing COUNTIF ranges': {
    book: () => bookOf(10_000, (r) => [`COUNTIF($A$1:A${r},A${r})`]), ops: () => typed(0, 0, 5), at: [5, 2], shows: 2,
  },
  'typing above 10,000 growing ranges': { book: () => bookOf(10_000, (r) => [`SUM($A$1:A${r})`]), ops: () => typed(0, 0, 5), at: [30, 2], shows: 470 },
  'typing where 100,000 use the cell': { book: () => bookOf(HUNDRED, (r) => [`$A$1+B${r}`]), ops: () => typed(0, 0, 5), at: [30, 2], shows: 35 },
  'typing at the start of a chain of 100,000': { book: () => bookOf(HUNDRED, (r) => [r === 1 ? 'A1' : `C${r - 1}+1`]), ops: () => typed(0, 0, 5), at: [30, 2], shows: 35 },
  'typing where 100,000 look something up': { book: () => bookOf(HUNDRED, (r) => [`VLOOKUP(A${r},$A$1:$B$100,2,FALSE)`]), ops: () => typed(30, 1, 500), at: [30, 2], shows: 500 },
  'typing above 100,000 running sums and what uses them': { book: () => bookOf(HUNDRED, (r) => [r === 1 ? 'A1' : `C${r - 1}+A${r}`, `IF(C${r}>10,C${r}*2,0)`]), ops: () => typed(0, 0, 5), at: [30, 3], shows: 940 },
  'typing among a million formulas': { book: () => bookOf(MILLION / 2, (r) => [`A${r}+B${r}`, `C${r}*$F$1`]), ops: () => typed(20, 0, 5), at: [20, 2], shows: 25 },
  'a row above 100,000 formulas': { book: () => bookOf(HUNDRED, (r) => [`A${r}+B${r}`]), ops: rowAbove, at: [31, 2], shows: 60 },
  'a row above a million formulas': { book: () => bookOf(MILLION / 2, (r) => [`A${r}+B${r}`, `C${r}*$B$2`]), ops: rowAbove, at: [31, 2], shows: 60 },
  'a row above a million sums': { book: () => bookOf(MILLION / 2, (r) => [`SUM(A${r}:B${r})`, `MAX(A${r}:C${r})`]), ops: rowAbove, at: [31, 2], shows: 60 },
};

interface Times { readonly ops: number; readonly applied: number; readonly noticed: number; readonly inSight: number; readonly longest: number; readonly all: number }
async function run({ book: make, ops: find, at: [row, column], shows }: Case): Promise<Times> {
  const book = make(), calculation = new Calculation(book);
  await calculation.finish();
  const start = used(), ops = find(book), found = used(), after = applyAll(book, ops), applied = used();
  calculation.update(after, ops);
  const noticed = used();
  let longest = noticed - start, inSight: number | undefined, before = noticed;
  for (let done = false; !done;) {
    done = calculation.calculate(10);
    const now = used();
    longest = Math.max(longest, now - before);
    before = now;
    if (inSight === undefined && calculation.value(0, row, column) === shows) inSight = now - start;
  }
  if (inSight === undefined) throw new Error(`${String(calculation.value(0, row, column))} is there and not ${String(shows)}`);
  return { ops: found - start, applied: applied - found, noticed: noticed - applied, inSight, longest, all: used() - start };
}

const HEADS = ['ops', 'applied', 'noticed', 'inSight', 'longest', 'all'] as const;
console.log(''.padEnd(54) + ['finding ops', 'applying', 'update()', 'in sight', 'longest', 'all done'].map((head) => head.padStart(12)).join(''));
for (const [name, one] of Object.entries(CASES)) {
  if (wanted.length && !wanted.some((part) => name.includes(part))) continue;
  const all: Times[] = [];
  for (let i = 0; i < runs; i++) all.push(await run(one));
  console.log(name.padEnd(54) + HEADS.map((key) => `${all.map((times) => times[key]).sort((a, b) => a - b)[runs >> 1]!.toFixed(1)} ms`.padStart(12)).join(''));
}
console.log(`Load of the server: ${loadavg().map((load) => load.toFixed(1)).join(', ')} on ${availableParallelism()} processors`);
