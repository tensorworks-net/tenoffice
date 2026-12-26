// Edits the workbooks of the corpus at random: `./dev node test/sheets-editing.corpus.ts [part of a path] [--formats xlsx,xls]
// [--every 10] [--steps 20] [--seed 1] [--cells 20000] [--write]`. What a file has wrong is put right first, and with --steps 0
// that is all. After each command the workbook has to be right, but for formulas that could not be read before, the same as in
// a shared one, and as before when it is undone. With --write the workbook also goes through a file, and has to say the same.
// Says what went wrong, how often, and an example, and what took long.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { applyAll } from '../src/core/document/op.ts';
import { DocumentError } from '../src/core/error.ts';
import { equal } from '../src/core/equal.ts';
import { repair, validate } from '../src/sheets/edit/check.ts';
import { random } from '../src/sheets/edit/testing.ts';
import { anyCommand, hasMore, isLarge, mistakes, problems } from '../src/sheets/edit/trying.ts';
import { tokenize } from '../src/sheets/formula/tokens.ts';
import { plainValue } from '../src/sheets/layout/environment.ts';
import type { Cell, Workbook } from '../src/sheets/model.ts';
import { cellName } from '../src/sheets/refs.ts';
import { xls } from '../src/sheets/xls/index.ts';
import { xlsx } from '../src/sheets/xlsx/index.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';

const { values, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true,
  options: {
    formats: { type: 'string', default: 'xlsx' }, every: { type: 'string', default: '1' }, steps: { type: 'string', default: '20' },
    seed: { type: 'string', default: '1' }, cells: { type: 'string', default: '20000' }, write: { type: 'boolean' },
  },
});
const readers = new Map(Object.entries({ xlsx, xls }).filter(([name]) => values.formats.split(',').includes(name)));
const documents = (await corpus())
  .filter(({ format }) => readers.has(format))
  .filter(({ path, copies = [] }) => [path, ...copies].some((name) => name.includes(wanted)))
  .filter((_, i) => i % Number(values.every) === 0);

const counts = { files: 0, refused: 0, repaired: 0, leftOut: 0, commands: 0, crashes: 0, wrong: 0, notWritten: 0 };
const found = new Map<string, { count: number; example: string }>(), slowest: { label: string; time: number; path: string }[] = [];
const note = (problem: string, example: string): void => {
  const known = found.get(problem);
  if (known) known.count++;
  else found.set(problem, { count: 1, example });
};
// Without the places and names, and which sheet it is in.
const PLACES = /\$?[A-Z]{1,3}\$?\d+(:\$?[A-Z]{1,3}\$?\d+)?|\d+(:\d+)?|"[^"]*"/g;
const general = (problem: string): string => problem.replace(PLACES, '#').replace(/#( #)+/g, '#').replace(/^.*?: /, '').slice(0, 100);

// What a cell can hold, of what was read.
const kept = (value: Cell['value']): unknown => {
  const plain = plainValue(value);
  return typeof plain === 'string' ? plain.slice(0, 32_767) : plain;
};

// What was looked for in a sheet that is gone, '#REF!A6', is in no file: Excel does not open one with it.
const written = (formula: string | undefined): string | undefined =>
  (formula?.includes('#REF!') ? tokenize(formula).map(({ type, text }) => (type === 'error' && text.startsWith('#REF!') ? '#REF!' : text)).join('') : formula);

// Values and formulas that a file did not keep. Of rich text only what it says: what its cell gives it is written out for
// each part.
function* lost(before: Workbook, after: Workbook): Generator<string> {
  for (const [i, { name, grid, type }] of before.sheets.entries()) {
    if (type === 'chartsheet' || type === 'dialog') continue; // it has no cells in a file
    const now = after.sheets[i]?.grid;
    if (!now) yield `${name}: there is no such sheet`;
    else for (const [row, column, { value, formula }] of grid.cells()) {
      const cell = now.cell(row, column);
      if (written(formula) !== cell?.formula || (formula === undefined && !equal(kept(value), plainValue(cell?.value)))) {
        const [was, is] = [formula ?? value, cell?.formula ?? cell?.value].map((one) => JSON.stringify(one)?.slice(0, 60));
        yield `${name}: ${cellName(row, column)} was ${was}, is ${is}`;
        break;
      }
    }
  }
}

// Where an error comes from; what a command threw is the cause of the one that says which command it was.
const whence = (error: unknown): string => {
  const { stack = String(error), cause } = error as Error;
  return (cause instanceof Error && cause.stack ? cause.stack : stack).split('\n').slice(0, 4).join(' ');
};

let isStopped = false;
process.once('SIGTERM', () => { isStopped = true; });
for (const { path, format, sha256, password } of documents) {
  await setImmediate();                    // lets a signal in
  if (isStopped) break;
  counts.files++;
  let book: Workbook;
  try {
    book = await readers.get(format)!.read!(readFileSync(join(LAB, 'corpus', path)), password === undefined ? {} : { password });
  } catch (error) {
    if (!(error instanceof DocumentError)) throw error;
    counts.refused++;
    continue;
  }
  const start = performance.now(), right = applyAll(book, repair(book)), time = performance.now() - start;
  if (time > 100) slowest.push({ label: 'repair', time, path });
  if (right !== book) counts.repaired++;
  for (const fault of new Set([...validate(book)].map(general))) note(`in the file: ${fault}`, path);
  for (const fault of new Set([...validate(right)].map(general))) note(`not repaired: ${fault}`, path);
  book = right;
  const size = book.sheets.reduce((sum, { grid }) => sum + [...grid.cells()].length, 0);
  if (size > Number(values.cells) || !book.sheets.some(({ type }) => type !== 'chartsheet')) {
    counts.leftOut++;
    continue;
  }
  const dice = random(Number(values.seed) * 1e6 + Number.parseInt(sha256.slice(0, 6), 16));
  const known = new Set([...problems(book)].map(general)), done: string[] = [];
  const last = (count: number): string => `${path}, ${done.slice(-count).join(', then ')}`;
  for (let step = 0; step < Number(values.steps); step++) {
    try {
      const { label, result, time } = anyCommand(book, dice);
      if (!result.ops.length) continue;
      counts.commands++;
      done.push(label);
      if (time > 300) slowest.push({ label, time, path });
      const next = applyAll(book, result.ops);
      const wrong = [...isLarge(book) ? problems(next) : mistakes(book, result)].filter((problem) => !known.has(general(problem)));
      for (const problem of new Set(wrong.map(general))) note(`${label.split(' ')[0]}: ${problem}`, `${last(3)}: ${wrong[0]}`);
      if (wrong.length) counts.wrong++;
      if (wrong.length || isLarge(next) !== isLarge(book) || hasMore(next, 100_000)) continue;
      book = next;
    } catch (error) {
      counts.crashes++;
      note(whence(error), `${last(2)}: ${String(error)}`);
    }
  }
  if (!values.write) continue;
  try {
    const [first] = lost(book, await xlsx.read!(await xlsx.write!(book)));
    if (first) {
      counts.notWritten++;
      note(`written: ${general(first)}`, `${last(6)}: ${first}`);
    }
  } catch (error) {
    counts.crashes++;
    note(`written: ${whence(error)}`, last(6));
  }
}

console.log(counts);
for (const [problem, { count, example }] of [...found].sort(([, a], [, b]) => b.count - a.count).slice(0, 60)) {
  console.log(`${count} × ${problem}\n    ${example.slice(0, 500)}`);
}
for (const { label, time, path } of slowest.sort((a, b) => b.time - a.time).slice(0, 10)) {
  console.log(`${Math.round(time)} ms ${label} ${path}`);
}
