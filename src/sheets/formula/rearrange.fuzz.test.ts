// Random workbooks, edited at random: what their cells show has to be what a calculation from scratch gives, after each edit and
// when all are taken back and made again. Now and then an edit comes while there is still something to be calculated.
import { expect, test } from 'vitest';
import type { SheetTable } from '../model.ts';
import { cellName, columnName } from '../refs.ts';
import { type Edit, type Entries, Following } from './testing.ts';

const RUNS = Number(process.env['FUZZ'] ?? 25), FIRST = Number(process.env['SEED'] ?? 1);
const ROWS = 14, COLUMNS = 8;

type Dice = (below: number) => number;
function diceOf(seed: number): Dice {
  let state = Math.imul(seed, 0x9e3779b1) >>> 0;
  return (below) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0;
    return Math.floor(((state ^ (state >>> 12)) >>> 0) / 2 ** 32 * below);
  };
}
const pick = <T>(dice: Dice, list: readonly T[]): T => list[dice(list.length)]!;

// '$B3', 'T!A1:C$4', 'A:B', '2:3', mostly in the columns before that of the formula: else there would be circles everywhere.
type At = readonly [sheet: string, column: number];
function place(dice: Dice, several: boolean, [own, before]: At): string {
  const from = before ? dice(5) ? own : pick(dice, own === 'T' ? ['S', 'T', 'U'] : ['S', 'U']) : own === 'T' ? 'S' : 'U';
  const most = from === own && before && dice(30) ? before : COLUMNS, sheet = from === own ? dice(8) ? '' : `${own}!` : `${from}!`;
  const row = (): string => `${dice(3) ? '' : '$'}${dice(ROWS) + 1}`, column = (): string => `${dice(3) ? '' : '$'}${columnName(dice(most))}`;
  if (!several) return sheet + column() + row();
  const whole = dice(12);
  if (!whole) return `${sheet}${column()}:${column()}`;
  return whole === 1 && from !== own ? `${sheet}${row()}:${row()}` : `${sheet}${column()}${row()}:${column()}${row()}`;
}

const FORMULAS = [
  'c+1', 'c*c', 'c&"x"', 'SUM(r)', 'SUM(r)', 'SUM(r,c)', 'COUNTA(r)', 'ROWS(r)', 'ROW(c)', 'COLUMNS(r)+c', 'IF(c>3,c,SUM(r))', 'INDEX(r,2,1)', 'MATCH(c,r,0)',
  'SUMIF(r,">3",c)', 'SUM(c:INDEX(r,1,1))', 'OFFSET(c,1,0)', 'INDIRECT("B3")', 'Some+c', 'SUM(Range)', 'Rate*c', 'SUM(Sales[Price])', 'Sales[[#This Row],[Price]]+c', 'SUM(Sales[#All])',
  'VLOOKUP(c,r,1,FALSE)', 'LOOKUP(2,r)', 'SUM(S:T!B2:C3)', 'ISREF(c)', 'SUM(r r)', 'LET(x,c,x+x)', 'SUBTOTAL(9,r)', 'r', '-r', 'Nowhere+1', 'COUNTBLANK(r)', 'ISFORMULA(c)', 'c#', 'SUM(c#)',
];
const SPILLS = ['r', 'r*2', 'SEQUENCE(3)', 'TRANSPOSE(r)', 'FILTER(r,r>2,"none")', 'SORT(r)'];
const formula = (dice: Dice, from: readonly string[], at: At): string => pick(dice, from).replace(/(?<![A-Za-z"\]\[])[cr](?![A-Za-z(\]\[])/g, (kind) => place(dice, kind === 'r', at));

function entry(dice: Dice, at: At): Entries[string] | null {
  const kind = at[0] === 'U' ? dice(5) : dice(12);
  if (kind < 4) return dice(9);
  if (kind === 4) return pick(dice, ['text', true, null, 0.5]);
  if (kind === 5) return `#=${formula(dice, SPILLS, at)}`;
  return `=${formula(dice, FORMULAS, at)}`;
}
const cells = (dice: Dice, count: number, sheet = 'S', prefix = `${sheet}!`): Record<string, Entries[string] | null> => Object.fromEntries(Array.from({ length: count }, () => {
  const column = dice(COLUMNS);
  return [prefix + cellName(dice(ROWS), column), entry(dice, [sheet, column])];
}));

function lines(dice: Dice): Edit {
  const what = pick(dice, ['rows', 'rows', 'columns'] as const), at = dice(what === 'rows' ? ROWS : COLUMNS), count = 1 + dice(3);
  const edit = dice(2) ? { insert: what, at, count } as const : { delete: what, at, count } as const;
  if (dice(4)) return dice(5) ? edit : { ...edit, put: cells(dice, 2) };
  const pieces = [[at, at + count - 1], [at + count + 1 + dice(3), at + count + 4 + dice(2)]] as const;
  return 'insert' in edit ? { insert: what, lines: pieces } : { delete: what, lines: pieces };
}

function anyEdit(dice: Dice, { book }: Following): Edit {
  const kind = dice(12);
  if (kind < 5) return lines(dice);
  if (kind === 5) return [{ path: ['names'], at: 0, remove: dice(2), insert: dice(2) ? [{ name: pick(dice, ['Some', 'Rate', 'Nowhere']), formula: `S!${place(dice, false, ['S', COLUMNS]).replace(/^.*!/, '')}` }] : [] }];
  if (kind === 6 && book.sheets[0]!.tables?.length) return [{ path: ['sheets', 0, 'tables', 0, 'range'], set: `A1:B${3 + dice(6)}` }];
  if (kind === 7) return [{ path: ['sheets', 0, 'grid'], edit: { rows: { hidden: dice(2) ? true : null! }, at: dice(ROWS), count: 2 } }];
  if (kind === 8) return { put: cells(dice, 2, pick(dice, ['T', 'U'])) };
  return { put: cells(dice, 1 + dice(3)) };
}

test(`${RUNS} random sessions`, async () => {
  const failed: string[] = [];
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const dice = diceOf(seed), done: string[] = [];
    const without = (all: Readonly<Record<string, Entries[string] | null>>): Entries => Object.fromEntries(Object.entries(all).filter(([, one]) => one !== null)) as Entries;
    const table: SheetTable = { id: 't', name: 'Sales', range: 'A1:B5', columns: [{ name: 'Item' }, { name: 'Price' }] };
    const following = await Following.of({ S: without(cells(dice, 50, 'S', '')), T: without(cells(dice, 20, 'T', '')), U: without(cells(dice, 20, 'U', '')) }, {
      names: [{ name: 'Some', formula: 'S!$B$4' }, { name: 'Range', formula: 'S!$A$2:$B$6' }, { name: 'Rate', formula: '1.5' }],
    }, { tables: [table] });
    try {
      for (let step = 0; step < 12; step++) {
        const edit = anyEdit(dice, following);
        done.push(JSON.stringify(edit));
        const length = done.length;
        following.calculation.sight = dice(2) ? () => [{ sheet: 0, top: length % 5, left: 0, bottom: 6, right: 4 }] : undefined;
        await following.edit(edit, dice(5) > 0);
        if (!dice(3)) following.calculation.calculate(0);
      }
      await following.compare('the last edit');
      await following.backAndForth();
    } catch (problem) {
      const all = RUNS > 1 ? [] : following.book.sheets.map(({ name, grid }, sheet) => `${name}: ${[...grid.cells()].map(([row, column, { formula, value }]) =>
        `${cellName(row, column)} ${formula === undefined ? JSON.stringify(value) : `=${formula} ${JSON.stringify(following.calculation.value(sheet, row, column))}`}`).join('  ')}`);
      failed.push(`SEED=${seed} FUZZ=1: ${String(problem)}\n  ${[...done, ...all].join('\n  ')}`);
    }
  }
  expect(failed.length, failed.sort((a, b) => a.length - b.length).slice(0, 3).join('\n')).toBe(0);
}, 600_000);
