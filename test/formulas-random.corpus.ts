// Formulas nobody wrote: every function with every kind of argument, in a workbook of ours that LibreOffice calculates. What
// comes out is compared with our own results, sorted by function. LibreOffice is not Excel: where it is known to go its own
// way is in OWN_WAYS, with what Excel does, and left out.
//
//   ./dev light node test/formulas-random.corpus.ts [--count 20000] [--seed 1] [--function NAME] [--nested 0.2] [--examples 3] [--format ods] [--own] [--errors] [--json file]
//
// With real Excel in LibreOffice's place, which works on another computer: `--ask <directory>` writes the workbooks for it,
// tools/office/calculate.ps1 has them calculated there, and `--answers <directory>`, with asked.json beside them and the same `--each`, compares.
// `--record <file>` adds what Excel gives to test/office/formulas.json, `--most` of each function: only where we give the same, for
// formulas-excel.test.ts, which sees that it stays so. What differs is known only from here.
// With `--ask`, `--format` can be xlsb, xls or ods too: what Excel makes of formulas written so. `--any` has also those that it cannot read.
// `--list <file>`: these formulas, one a line, in place of those at random. `--each`: how many formulas in a workbook, of which Excel refuses the whole if it cannot read one.
//
// `--format`: what LibreOffice reads, which is how it gets the functions that it does not know by the names in xlsx. `--own` shows
// what is otherwise left out, `--errors` also where both have an error, but not the same. `--json` writes down
// everything that differs. `--nested` is the share of formulas made of several functions.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { Calculation } from '../src/sheets/formula/calculation.ts';
import { isReadable } from '../src/sheets/formula/readable.ts';
import { read, write } from '../src/sheets/index.ts';
import type { Scalar, Workbook } from '../src/sheets/model.ts';
import { type Answer, ARRAYS, HEIGHT, plain, same, WIDTH, workbookOf } from './asked.ts';
import { callOf, formulaOf, FUNCTIONS } from './calls.ts';
import { dice } from './dice.ts';
import { ownWay } from './own-ways.ts';

const { values: options } = parseArgs({ options: {
  count: { type: 'string', default: '20000' }, seed: { type: 'string', default: '1' }, function: { type: 'string' }, nested: { type: 'string', default: '0.2' },
  examples: { type: 'string', default: '3' }, own: { type: 'boolean', default: false }, format: { type: 'string', default: 'xlsx' }, errors: { type: 'boolean', default: false }, json: { type: 'string' }, ask: { type: 'string' }, answers: { type: 'string' }, list: { type: 'string' }, record: { type: 'string' }, most: { type: 'string', default: '8' }, any: { type: 'boolean', default: false }, each: { type: 'string', default: '4000' },
} });
const count = Number(options.count), names = options.function ? options.function.toUpperCase().split(',') : [...FUNCTIONS.keys()];
const roll = dice(Number(options.seed));

// ---- the formulas, and the workbook they are in ----

interface Asked { readonly formula: string; readonly name: string }
const asked = new Map<string, Asked>();
if (options.list) for (const formula of readFileSync(options.list, 'utf8').split('\n').filter(Boolean)) asked.set(formula, { formula, name: /^[\w.]*/.exec(formula)![0] || '(operators)' });
for (let i = 0; !options.list && asked.size < count && i < count * 3; i++) {
  const nested = !options.function && roll(1000) < Number(options.nested) * 1000, name = names[i % names.length]!;
  const formula = nested ? formulaOf(roll) : callOf(name, roll);
  if ((options.ask || options.answers) && !options.any && !isReadable(formula)) continue; // nor would anybody get it into Excel
  // A unit matrix as large as a date is too much for Excel, which then leaves the whole workbook half calculated.
  if (options.ask && /\bMUNIT\((?!\d{1,3}(?:\.\d+)?\))/.test(formula)) continue;
  asked.set(formula, { formula, name: nested ? '(nested)' : name });
}

// ---- both answers ----

const base = join(homedir(), 'tenoffice/tmp/formulas/random'), format = options.format === 'ods' ? 'ods' : 'xlsx';
mkdirSync(base, { recursive: true });
const directory = mkdtempSync(join(base, 'run-')), profile = join(directory, 'profile'), out = join(directory, 'out');
mkdirSync(join(profile, 'user'), { recursive: true });
process.once('exit', () => { if (!process.env['KEEP']) rmSync(directory, { recursive: true, force: true }); });

// Undefined if LibreOffice does not come to an end.
let asking = 0;
async function theirsOf(book: Workbook, seconds: number): Promise<Workbook | undefined> {
  if (options.answers) {
    const file = join(options.answers, `asked-${++asking}.xlsx`);
    return existsSync(file) ? read(readFileSync(file)) : undefined;
  }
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

const show = (value: Scalar | undefined): string => (typeof value === 'object' ? value.error : typeof value === 'string' ? JSON.stringify(value.length > 70 ? `${value.slice(0, 70)}…` : value) : String(value));

// ---- the comparison ----

// Excel 2021 lacks what came later.
const ROUGH = /\b(?:BESSEL[IJKY]|XIRR|YIELD|ODDFYIELD|RATE|IRR|IM[A-Z0-9]+)\(/;
function excelsWay(formula: string, we: Answer, they: Answer): string | undefined {
  if (typeof they === 'object' && they.error === '#NAME?') return 'a function that this Excel does not have';
  if (/\bROT13\(/.test(formula)) return 'a function of LibreOffice, which it takes for something else';
  if (/\b(?:(?:LEFT|RIGHT|MID|LEN|FIND|SEARCH|REPLACE)B|ASC)\(/.test(formula)) return 'it counts bytes only in Chinese, Japanese and Korean';
  if (typeof we === 'number' && typeof they === 'number' && ROUGH.test(formula) && Math.abs(we - they) <= 2e-6 * Math.max(Math.abs(we), Math.abs(they))) return 'it is less exact there';
  if (/(?!^)\bTRANSPOSE\((?:Data!)?\w+:/.test(formula)) return 'it turns a range over only in a formula for arrays';
  if (/\bSUMPRODUCT\(.*\bIF(?:S|ERROR|NA)?\(/.test(formula)) return 'it looks at one cell of a range there, but in a formula for arrays';
  const digits = (value: Answer): string => String(value).replace(/\d+(?:\.\d+)?(?:E[-+]\d+)?/g, (number) => (Math.abs(Number(number)) < 1e-14 ? '0' : Number(number).toPrecision(11)));
  if (typeof we === 'string' && typeof they === 'string' && ROUGH.test(formula) && digits(we) === digits(they)) return 'it is less exact there';
  return undefined;
}

const agreed: Record<string, unknown> = {};
interface Tally { right: number; own: number; wrong: number; readonly examples: string[] }
const tallies = new Map<string, Tally>(), ways = new Map<string, number>(), lines: string[] = [];
const AT_ONCE = options.ask || options.answers ? Number(options.each) : 1000, FEWEST = 2;           // formulas in a workbook, also after halving one that LibreOffice does not finish
const endless: string[] = [], refused: number[] = [];
async function compareAll(piece: readonly Asked[]): Promise<void> {
  if (options.ask) {
    mkdirSync(options.ask, { recursive: true });
    const kind = options.format as 'xlsx';
    return writeFileSync(join(options.ask, `asked-${++asking}.${kind}`), await write(workbookOf(piece.map(({ formula }) => formula)), kind));
  }
  const book = workbookOf(piece.map(({ formula }) => formula)), theirs = await theirsOf(book, piece.length < AT_ONCE / 2 ? 12 : 30);
  if (!theirs && options.answers) return void refused.push(asking); // or not finished: calculate.ps1 does not save those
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
  const other = a.findIndex((value, i) => !same(value, b[i], options.errors));
  if (other < 0) {
    // Not what depends on where it is, nor what is not exact
    const isKept = tally.right < Number(options.most) && !/\b(?:ROW|COLUMN|CELL|INDIRECT|SHEETS?|FORMULATEXT|INFO|OFFSET|NOW|TODAY|RAND\w*)\(|(?<![!\w$":])\$?[A-Z]{1,3}\$?\d+(?![\w("])/.test(formula);
    if (isKept) agreed[formula] = isArray ? Array.from({ length: HEIGHT }, (_, r) => b.slice(r * WIDTH, (r + 1) * WIDTH).map((value) => value ?? null)) : b[0] ?? null;
    return void tally.right++;
  }
  const way = options.answers ? excelsWay(formula, a[other], b[other]) : ownWay(formula, a[other], b[other]), we = show(a[other]), they = show(b[other]);
  lines.push(JSON.stringify({ name, formula, at: other, we, they, way }));
  if (way) {
    tally.own++;
    ways.set(way, (ways.get(way) ?? 0) + 1);
    if (!options.own) return;
  }
  tally.wrong++;
  tally.examples.push(`${formula}${other ? ` [${Math.floor(other / WIDTH)},${other % WIDTH}]` : ''}  we ${we}  they ${they}${way ? `  (${way})` : ''}`);
}

// What was asked is with the answers, for another version of this might ask something else.
const all: readonly Asked[] = options.answers ? JSON.parse(readFileSync(join(options.answers, 'asked.json'), 'utf8')) : [...asked.values()];
if (options.ask) { mkdirSync(options.ask, { recursive: true }); writeFileSync(join(options.ask, 'asked.json'), JSON.stringify(all)); }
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
if (refused.length) console.log(`Excel did not open: ${refused.join(' ')}`);
if (options.record) {
  const before: Record<string, unknown> = existsSync(options.record) ? JSON.parse(readFileSync(options.record, 'utf8')) : {};
  writeFileSync(options.record, `{\n${Object.entries({ ...before, ...agreed }).map(([formula, value]) => `${JSON.stringify(formula)}: ${JSON.stringify(value)}`).join(',\n')}\n}\n`);
}
