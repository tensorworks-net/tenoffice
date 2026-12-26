// Formulas nobody wrote: every function with every kind of argument, in a workbook of ours that LibreOffice calculates. What
// comes out is compared with our own results, sorted by function. LibreOffice is not Excel: where it is known to go its own
// way is in OWN_WAYS, with what Excel does, and left out.
//
//   ./dev light node test/formulas-random.corpus.ts [--count 20000] [--seed 1] [--function NAME] [--nested 0.2] [--examples 3] [--format ods] [--own] [--errors] [--json file]
//
// `--format`: what LibreOffice reads, which is how it gets the functions that it does not know by the names in xlsx. `--own` shows
// what is otherwise left out, `--errors` also where both have an error, but not the same. `--json` writes down
// everything that differs. `--nested` is the share of formulas made of several functions.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { isRichText, plainText } from '../src/core/text/text.ts';
import { createSheet, createWorkbook } from '../src/sheets/create.ts';
import { Calculation } from '../src/sheets/formula/calculation.ts';
import { gridOf } from '../src/sheets/grid.ts';
import { read, write } from '../src/sheets/index.ts';
import type { Cell, CellValue, Scalar, Workbook } from '../src/sheets/model.ts';
import { cellName, columnIndex } from '../src/sheets/refs.ts';
import { callOf, DATA, formulaOf, FUNCTIONS } from './calls.ts';
import { dice } from './dice.ts';
import { ownWay } from './own-ways.ts';

const { values: options } = parseArgs({ options: {
  count: { type: 'string', default: '20000' }, seed: { type: 'string', default: '1' }, function: { type: 'string' }, nested: { type: 'string', default: '0.2' },
  examples: { type: 'string', default: '3' }, own: { type: 'boolean', default: false }, format: { type: 'string', default: 'xlsx' }, errors: { type: 'boolean', default: false }, json: { type: 'string' },
} });
const count = Number(options.count), names = options.function ? options.function.toUpperCase().split(',') : [...FUNCTIONS.keys()];
const roll = dice(Number(options.seed));

// ---- the formulas, and the workbook they are in ----

// Each formula has a row of its own, or as many as it may fill if it gives an array.
const ARRAYS = /^(MINVERSE|MMULT|MUNIT|FREQUENCY|GROWTH|TREND|LINEST|LOGEST|MODE\.MULT|TRANSPOSE|FILTER|SORT|SORTBY|UNIQUE|TAKE|DROP|TOCOL|TOROW|EXPAND|CHOOSECOLS|CHOOSEROWS|HSTACK|VSTACK|WRAPCOLS|WRAPROWS|SEQUENCE|TEXTSPLIT|INDEX|OFFSET)\(/;
const HEIGHT = 3, WIDTH = 3;
interface Asked { readonly formula: string; readonly name: string }
const asked = new Map<string, Asked>();
for (let i = 0; asked.size < count && i < count * 3; i++) {
  const nested = !options.function && roll(1000) < Number(options.nested) * 1000, name = names[i % names.length]!;
  const formula = nested ? formulaOf(roll) : callOf(name, roll);
  asked.set(formula, { formula, name: nested ? '(nested)' : name });
}

const data: [number, number, Cell][] = Object.entries(DATA).flatMap(([letter, column]) => column.flatMap((value, at) =>
  (value === null ? [] : [[at, columnIndex(letter), typeof value === 'string' && value.startsWith('=') ? { formula: value.slice(1) } : { value }] as [number, number, Cell]])));
const workbook = (piece: readonly Asked[]): Workbook => {
  const cells = piece.map(({ formula }, i): [number, number, Cell] => {
    const at = i * HEIGHT;
    return [at, 1, ARRAYS.test(formula) ? { formula, array: `${cellName(at, 1)}:${cellName(at + HEIGHT - 1, WIDTH)}` } : { formula }];
  });
  return { ...createWorkbook(), sheets: [createSheet('Asked', 'asked', gridOf({ cells })), createSheet('Data', 'data', gridOf({ cells: data }))] };
};

// ---- both answers ----

const base = join(homedir(), 'tenoffice/tmp/formulas/random'), format = options.format === 'ods' ? 'ods' : 'xlsx';
mkdirSync(base, { recursive: true });
const directory = mkdtempSync(join(base, 'run-')), profile = join(directory, 'profile'), out = join(directory, 'out');
mkdirSync(join(profile, 'user'), { recursive: true });
process.once('exit', () => { if (!process.env['KEEP']) rmSync(directory, { recursive: true, force: true }); });

// Undefined if LibreOffice does not come to an end.
async function theirsOf(book: Workbook, seconds: number): Promise<Workbook | undefined> {
  writeFileSync(join(directory, `asked.${format}`), await write(book, format));
  rmSync(out, { recursive: true, force: true });
  const env = { ...process.env, TMPDIR: directory, HOME: directory, SAL_USE_VCLPLUGIN: 'svp', LC_ALL: 'en_US.UTF-8' };
  try {
    execFileSync('timeout', ['-s', 'KILL', String(seconds), 'soffice', `-env:UserInstallation=file://${profile}`, '--headless', '--norestore', '--convert-to', 'xlsx', '--outdir', out, join(directory, `asked.${format}`)], { env, stdio: 'ignore' });
  } catch {
    // What is missing then is seen. What the script has started goes on without it.
    spawnSync('pkill', ['-KILL', '-f', directory]);
  }
  return existsSync(join(out, 'asked.xlsx')) ? read(readFileSync(join(out, 'asked.xlsx'))) : undefined;
}

const plain = (value: CellValue | undefined): Scalar | undefined => (isRichText(value) ? plainText(value) : value);
const show = (value: Scalar | undefined): string => (typeof value === 'object' ? value.error : typeof value === 'string' ? JSON.stringify(value.length > 70 ? `${value.slice(0, 70)}…` : value) : String(value));

export type Answer = Scalar | undefined;
const isNothing = (value: Answer): boolean => value === undefined || value === '';
function same(a: Answer, b: Answer): boolean {
  if (typeof a === 'number' && typeof b === 'number') return a === b || Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b)) || Math.abs(a - b) < 1e-13;
  // LibreOffice has other errors than Excel for most things.
  if (typeof a === 'object' && typeof b === 'object') return a.error === b.error || !options.errors;
  if (typeof a === 'boolean' && typeof b === 'number') return Number(a) === b;
  if (typeof b === 'boolean' && typeof a === 'number') return Number(b) === a;
  if (typeof a === 'string' && typeof b === 'string') return a === b || a.replaceAll('\r', '') === b.replaceAll('\r', '');
  return a === b || (isNothing(a) && isNothing(b));
}

// ---- the comparison ----

interface Tally { right: number; own: number; wrong: number; readonly examples: string[] }
const tallies = new Map<string, Tally>(), ways = new Map<string, number>(), lines: string[] = [];
const AT_ONCE = 1000, FEWEST = 2;           // formulas in a workbook, also after halving one that LibreOffice does not finish
const endless: string[] = [];
async function compareAll(piece: readonly Asked[]): Promise<void> {
  const book = workbook(piece), theirs = await theirsOf(book, piece.length < AT_ONCE / 2 ? 12 : 30);
  if (!theirs) {
    const half = piece.length >> 1;
    if (piece.length < FEWEST) return void endless.push(...piece.map(({ formula }) => formula));
    await compareAll(piece.slice(0, half));
    return compareAll(piece.slice(half));
  }
  const calculation = new Calculation(book, { all: true });
  await calculation.finish();
  piece.forEach((one, i) => compare(one, i * HEIGHT, calculation, theirs));
}

function compare({ formula, name }: Asked, at: number, ours: Calculation, theirs: Workbook): void {
  const tally = tallies.get(name) ?? { right: 0, own: 0, wrong: 0, examples: [] }, isArray = ARRAYS.test(formula);
  tallies.set(name, tally);
  const a: Answer[] = [], b: Answer[] = [];
  for (let r = 0; r < (isArray ? HEIGHT : 1); r++) for (let c = 0; c < (isArray ? WIDTH : 1); c++) {
    a.push(ours.value(0, at + r, 1 + c));
    b.push(plain(theirs.sheets[0]!.grid.cell(at + r, 1 + c)?.value));
  }
  const other = a.findIndex((value, i) => !same(value, b[i]));
  if (other < 0) return void tally.right++;
  const way = ownWay(formula, a[other], b[other]), we = show(a[other]), they = show(b[other]);
  lines.push(JSON.stringify({ name, formula, at: other, we, they, way }));
  if (way) {
    tally.own++;
    ways.set(way, (ways.get(way) ?? 0) + 1);
    if (!options.own) return;
  }
  tally.wrong++;
  tally.examples.push(`${formula}${other ? ` [${Math.floor(other / WIDTH)},${other % WIDTH}]` : ''}  we ${we}  they ${they}${way ? `  (${way})` : ''}`);
}

const all = [...asked.values()];
for (let from = 0; from < all.length; from += AT_ONCE) await compareAll(all.slice(from, from + AT_ONCE));
const totals = [...tallies.values()].reduce((sum, { right, own, wrong }) => ({ right: sum.right + right, own: sum.own + own, wrong: sum.wrong + wrong }), { right: 0, own: 0, wrong: 0 });
for (const [name, { right, own, wrong, examples }] of [...tallies].filter(([, { wrong }]) => wrong).sort((a, b) => b[1].wrong - a[1].wrong)) {
  console.log(`${name}: ${wrong} differ, ${right} agree${own ? `, ${own} left out` : ''}`);
  for (const example of examples.slice(0, Number(options.examples))) console.log(`    ${example}`);
}
console.log([...ways].sort((a, b) => b[1] - a[1]).map(([way, times]) => `${times}  ${way}`).join('\n'));
if (endless.length) console.log(`LibreOffice does not come to an end with ${endless.join('  ')}`);
console.log(`${asked.size} formulas of ${tallies.size} functions, seed ${options.seed}: ${totals.right} agree, ${totals.own} LibreOffice's own ways, ${totals.wrong} differ`);
if (options.json) writeFileSync(options.json, lines.join('\n'));
