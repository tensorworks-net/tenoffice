// Recalculates the spreadsheets of the corpus and compares with the results that Excel or LibreOffice left in them.
//   ./dev node test/formulas.corpus.ts [part of a path] [--function NAME] [--examples n] [--part 0/4] [--json file] [--wrong file] [--list 1] [--largest MB]
// `--wrong` writes every difference into a file, a line of JSON each, to be sorted by cause.
// `--list` names each file before it is read, to see which one takes long or is too much. `--largest` leaves out what is larger.
// A formula is wrong here when what it uses was right and its result is not; the functions in it are counted then. What
// depends on the time or on chance is left out. Results are compared to 10 digits.
import { appendFileSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DocumentError } from '../src/core/error.ts';
import { Calculation } from '../src/sheets/formula/calculation.ts';
import { isForeignFunction } from '../src/sheets/formula/functions/index.ts';
import { tryParse } from '../src/sheets/formula/parse.ts';
import { tokenize } from '../src/sheets/formula/tokens.ts';
import { isRichText, plainText } from '../src/core/text/text.ts';
import { read } from '../src/sheets/index.ts';
import type { CellValue, Scalar, Workbook } from '../src/sheets/model.ts';
import { cellName, parseArea } from '../src/sheets/refs.ts';

const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const at = args.indexOf(`--${name}`);
  return at < 0 ? undefined : args.splice(at, 2)[1];
};
const only = option('function')?.toUpperCase(), examples = Number(option('examples') ?? 1), json = option('json'), differences = option('wrong'), named = option('list'), largest = Number(option('largest') ?? 60) * 1e6;
const [part, parts] = (option('part') ?? '0/1').split('/').map(Number) as [number, number];
const wanted = args[0] ?? '';
const root = join(homedir(), 'tenoffice/corpus');
const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((name) => /\.(xlsx|xlsm|xlsb|xls|ods|fods)$/i.test(name) && name.includes(wanted)).sort().filter((_, i) => i % parts === part);

const VOLATILE = /^(RAND|RANDBETWEEN|RANDARRAY|RAND\.NV|RANDBETWEEN\.NV|NOW|TODAY|INFO|CELL|CURRENT|STYLE|RTD|DDE|FORMULA|WEBSERVICE)$/;

interface Tally { right: number; wrong: number; readonly examples: string[] }
const tallies = new Map<string, Tally>(), unknown = new Map<string, number>(), worst: [wrong: number, file: string][] = [];
const totals = { files: 0, unread: 0, tooLarge: 0, failed: 0, slow: 0, formulas: 0, right: 0, wrong: 0, after: 0, skipped: 0, unreadable: 0 };
const problems: string[] = [];

const plain = (value: CellValue | undefined): Scalar | undefined => (isRichText(value) ? plainText(value) : value);
const show = (value: Scalar | undefined): string => (typeof value === 'object' ? value.error : typeof value === 'string' ? JSON.stringify(value.length > 60 ? `${value.slice(0, 60)}…` : value) : String(value));

// Excel writes #VALUE! for the errors that came later, and what they really are elsewhere.
const LATER_ERRORS = new Set(['#SPILL!', '#CALC!', '#FIELD!', '#BLOCKED!', '#CONNECT!']);
// LibreOffice has numbers for these, and for others that Excel does not tell apart: any error is as good.
const NUMBERED_ERRORS = new Set(['#VALUE!', '#NUM!']);
// Excel's own results of these have only 6 to 8 right digits.
const ROUGH = /^(BESSEL[IJKY]|I?RR|XIRR|RATE|YIELD|ODDFYIELD|ERFC?(\.PRECISE)?)$/;
// And of these before Excel 2010, though binary files do not say which wrote them.
const ONCE_ROUGH = /^(NORM|T|CHI|F|GAMMA|BETA|LOG|LOGNORM|CONFIDENCE|CRITBINOM|BINOM|POISSON)S?(DIST|INV|)$|^NORMS(DIST|INV)$/;
function same(a: Scalar | undefined, b: Scalar | undefined, digits = 10, isOpen = false): boolean {
  if (typeof a === 'number' && typeof b === 'number') return a === b || Math.abs(a - b) <= 10 ** -digits * Math.max(Math.abs(a), Math.abs(b)) || Math.abs(a - b) < 10 ** -(digits + 3);
  if (typeof a === 'object' && typeof b === 'object') return a.error === b.error || (isOpen && NUMBERED_ERRORS.has(b.error)) || (b.error === '#VALUE!' && LATER_ERRORS.has(a.error));
  if (typeof a === 'object' && a.error === b) return true;
  if (typeof a === 'boolean' && typeof b === 'number') return Number(a) === b; // LibreOffice's are numbers
  if (typeof b === 'boolean' && typeof a === 'number') return Number(b) === a;
  if ((a === '' || a === undefined) && (b === '' || b === undefined)) return true;
  return a === b || (typeof a === 'string' && typeof b === 'string' && a.replaceAll('\r', '') === b.replaceAll('\r', ''));
}

for (const file of files) {
  const path = join(root, file);
  if (statSync(path).size > largest) {
    totals.tooLarge++;
    continue;
  }
  if (named) console.error(file);
  let book: Workbook;
  try {
    book = await read(new Uint8Array(readFileSync(path)));
  } catch (error) {
    if (error instanceof DocumentError) totals.unread++; // damaged, or encrypted
    else {
      totals.failed++;
      problems.push(`not read, ${file}: ${String(error).slice(0, 200)}`);
    }
    continue;
  }
  totals.files++;
  try {
    // Of the processor: others may be busy on the same machine.
    const start = process.cpuUsage(), used = (): number => { const { user, system } = process.cpuUsage(start); return (user + system) / 1000; };
    const calculation = new Calculation(book, { all: true });
    let done = false;
    do while (!(done = calculation.calculate(500)) && used() < 30_000); while (done && await calculation.load());
    const time = used();
    if (!done || time > 5000) {
      totals.slow++;
      problems.push(`${done ? `took ${Math.round(time)} ms` : 'never ends'}: ${file}`);
      if (!done) continue;
    }
    compareAll(file, book, calculation);
  } catch (error) {
    totals.failed++;
    problems.push(`${file}: ${(error as Error).stack?.split('\n').slice(0, 4).join(' ')}`);
  }
}

function compareAll(file: string, book: Workbook, calculation: Calculation): void {
  const wrong = new Set<string>(), tainted = new Set<string>(), before = totals.wrong;
  const defined = new Set(book.names.filter(({ macro }) => !macro).map(({ name }) => name.toUpperCase()));
  const isOld = /\.xls$/i.test(file);
  const formulas: { sheet: number; row: number; column: number; names: string[]; key: string }[] = [];
  for (const [sheet, { grid, type }] of book.sheets.entries()) {
    if (type === 'macro') continue;
    for (const [row, column, cell] of grid.cells()) {
      const area = calculation.filled(sheet, row, column);
      if (cell.formula === undefined && !cell.table && !area) continue;
      const key = `${sheet}:${row}:${column}`;
      const first = area ? grid.cell(area.top, area.left) : cell;
      const names = [...new Set(tokenize(first?.formula ?? '').filter(({ type }) => type === 'function').map(({ text }) => text.toUpperCase()))];
      const foreign = names.filter((name) => isForeignFunction(name) && !/^(LET|LAMBDA)$/.test(name) && !defined.has(name));
      for (const name of foreign) unknown.set(name, (unknown.get(name) ?? 0) + 1);
      const unreadable = first?.formula !== undefined && tryParse(first.formula) === undefined;
      if (unreadable && totals.unreadable++ < 8) problems.push(`cannot read ${first.formula!.slice(0, 150)} in ${file}`);
      // What cannot be calculated has the result of the file, which says nothing.
      if (calculation.formulaIn(sheet, row, column)?.program?.foreign || foreign.length || names.some((name) => VOLATILE.test(name)) || /_xll|\[\d+\]!/i.test(first?.formula ?? '') || cell.value === undefined) tainted.add(key);
      else {
        formulas.push({ sheet, row, column, names, key });
        if (!same(calculation.value(sheet, row, column), plain(cell.value), names.some((name) => ROUGH.test(name) || (isOld && ONCE_ROUGH.test(name))) ? 6 : 10, /ods$/i.test(file))) wrong.add(key);
      }
    }
  }
  // What follows from something volatile.
  const queue = [...tainted];
  for (const key of queue) {
    const [sheet, row, column] = key.split(':').map(Number) as [number, number, number];
    for (const user of calculation.dependents({ sheet, row, column })) {
      const at = `${user.sheet}:${user.row}:${user.column}`;
      if (!tainted.has(at)) queue.push(at);
      tainted.add(at);
    }
  }
  for (const { sheet, row, column, names, key } of formulas) {
    if (tainted.has(key)) {
      totals.skipped++;
      continue;
    }
    totals.formulas++;
    const isWrong = wrong.has(key);
    if (isWrong) {
      const area = calculation.filled(sheet, row, column);
      const first = { sheet, row: area?.top ?? row, column: area?.left ?? column };
      const follows = calculation.precedents(first).some(({ sheet: s, top, left, bottom, right }) => {
        if ((bottom - top + 1) * (right - left + 1) > 1000) return [...wrong].some((other) => other !== key && within(other, s, top, left, bottom, right));
        for (let r = top; r <= bottom; r++) for (let c = left; c <= right; c++) if (`${s}:${r}:${c}` !== key && wrong.has(`${s}:${r}:${c}`)) return true;
        return false;
      });
      if (follows) {
        totals.after++;
        continue;
      }
    }
    totals[isWrong ? 'wrong' : 'right']++;
    const example = (): { formula: string; ours: string; theirs: string; at: string } => {
      const cell = book.sheets[sheet]!.grid.cell(row, column)!, area = cell.formula === undefined ? calculation.filled(sheet, row, column) : undefined;
      const formula = area ? `(part of an array) ${book.sheets[sheet]!.grid.cell(area.top, area.left)?.formula ?? ''}` : cell.formula ?? '';
      return { formula, ours: show(calculation.value(sheet, row, column)), theirs: show(plain(cell.value)), at: `${book.sheets[sheet]!.name}!${cellName(row, column)}` };
    };
    if (isWrong && differences) {
      const one = example(), { application, modified } = book.properties;
      appendFileSync(differences, `${JSON.stringify({ file, application, modified, ...one, values: filledIn(book, sheet, one.formula).slice(0, 400), names })}\n`);
    }
    for (const name of names.length ? names : ['operators only']) {
      let tally = tallies.get(name);
      if (!tally) tallies.set(name, (tally = { right: 0, wrong: 0, examples: [] }));
      tally[isWrong ? 'wrong' : 'right']++;
      if (isWrong && (tally.examples.length < examples || (only === name && tally.examples.length < 40))) {
        const { formula, ours, theirs, at } = example();
        tally.examples.push(`=${filledIn(book, sheet, formula).slice(0, 300)}  gives ${ours}, not ${theirs}  [${file} ${at}]`);
      }
    }
  }
  if (totals.wrong > before) worst.push([totals.wrong - before, file]);
}

// A formula with the values of the cells it names instead of the names.
function filledIn(book: Workbook, sheet: number, formula: string): string {
  const read = (at: number, row: number, column: number): string => {
    const cell = book.sheets[at]?.grid.cell(row, column);
    return cell?.value === undefined ? '(empty)' : show(plain(cell.value));
  };
  return tokenize(formula).map(({ type, text }) => {
    const area = type === 'area' ? parseArea(text) : undefined;
    if (!area || area.whole) return text;
    const at = area.sheet?.sheet === undefined ? sheet : book.sheets.findIndex(({ name }) => name === area.sheet!.sheet);
    const { from, to = from } = area, rows = to.row - from.row + 1, columns = to.column - from.column + 1;
    if (rows * columns > 24) return text;
    if (rows * columns === 1) return read(at, from.row, from.column);
    return `{${Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => read(at, from.row + r, from.column + c)).join(',')).join(';')}}`;
  }).join('');
}
function within(key: string, sheet: number, top: number, left: number, bottom: number, right: number): boolean {
  const [s, r, c] = key.split(':').map(Number) as [number, number, number];
  return s === sheet && r >= top && r <= bottom && c >= left && c <= right;
}

const list = [...tallies].filter(([name, { wrong }]) => (only ? name === only : wrong > 0)).sort((a, b) => b[1].wrong - a[1].wrong);
if (json) writeFileSync(json, JSON.stringify({ totals, problems, tallies: [...tallies] }));
console.log(totals);
for (const problem of problems.slice(0, 40)) console.log(problem);
for (const [count, file] of worst.sort((a, b) => b[0] - a[0]).slice(0, 25)) console.log(`${count} wrong in ${file}`);
if (unknown.size) console.log(`Unknown functions: ${[...unknown].sort((a, b) => b[1] - a[1]).map(([name, count]) => `${name} ${count}`).join(', ')}`);
for (const [name, { right, wrong, examples: shown }] of list) {
  console.log(`${name}: ${wrong} wrong, ${right} right`);
  for (const example of shown) console.log(`    ${example}`);
}
