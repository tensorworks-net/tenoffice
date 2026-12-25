// Edits the spreadsheets of the corpus at random, follows each edit, and compares with a calculation from scratch:
//
//   ./dev node test/formulas-edits.corpus.ts [part of a path] [--files 200] [--seed 1] [--list 1]
//
// Half of the files are opened as if they had been saved with our results, which then have to stay. `takeChanges` has to
// name every cell that shows something else after an edit.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { apply, type Op } from '../src/core/document/op.ts';
import { DocumentError } from '../src/core/error.ts';
import { SharedWorkbook } from '../src/sheets/edit/index.ts';
import { putCells, spillsOf } from '../src/sheets/edit/selection.ts';
import { Calculation, type CellAddress } from '../src/sheets/formula/calculation.ts';
import { read } from '../src/sheets/index.ts';
import type { GridEdit } from '../src/sheets/grid.ts';
import type { Scalar, Workbook } from '../src/sheets/model.ts';
import { cellName } from '../src/sheets/refs.ts';

const args = process.argv.slice(2);
const option = (name: string): string | undefined => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
const part = args[0]?.startsWith('--') === false ? args[0] : '', wanted = Number(option('files') ?? 200), named = option('list');
let seed = Number(option('seed') ?? 1);
const random = (n: number): number => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return Math.floor((seed / 0x80000000) * n);
};
const pick = <T>(list: readonly T[]): T => list[random(list.length)]!;

const EDITS = 8;                           // of each file
const UNSTEADY = /\b(?:RAND|RANDBETWEEN|RANDARRAY|NOW|TODAY|CELL|INFO|RAND\.NV|RANDBETWEEN\.NV)\(/i;
const root = join(homedir(), 'tenoffice/corpus');
const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) => /\.(?:xlsx|xlsm|xls|ods)$/i.test(file) && file.includes(part)).sort();
const totals = { files: 0, edits: 0, refused: 0, compared: 0, wrong: 0, silent: 0, circular: 0, failed: 0 };

const nameOf = ({ sheet, row, column }: CellAddress): string => `${sheet}!${cellName(row, column)}`;
const show = (value: Scalar | undefined): string => JSON.stringify(value ?? null);
const same = (a: Scalar | undefined, b: Scalar | undefined): boolean =>
  show(a) === show(b) || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b), 1e-6));

interface Placed extends CellAddress { readonly text: string }
const formulasOf = (book: Workbook): Placed[] => book.sheets.flatMap(({ grid }, sheet) =>
  [...grid.cells()].flatMap(([row, column, { formula, table }]) => (formula !== undefined || table ? [{ sheet, row, column, text: formula ?? '' }] : [])));

// The cells that depend on the time, on chance, or on what cannot be calculated here.
function unsteady(book: Workbook, calculation: Calculation): Set<string> {
  const queue: CellAddress[] = formulasOf(book).filter((cell) => UNSTEADY.test(cell.text) || calculation.formulaIn(cell.sheet, cell.row, cell.column)?.program?.foreign);
  const found = new Set(queue.map(nameOf));
  const add = (cell: CellAddress): void => {
    if (found.has(nameOf(cell))) return;
    found.add(nameOf(cell));
    queue.push(cell);
  };
  for (const { sheet, row, column } of queue) {
    calculation.dependents({ sheet, row, column }).forEach(add);
    const area = calculation.filled(sheet, row, column);
    if (area?.top !== row || area.left !== column) continue;
    for (let r = area.top; r <= area.bottom; r++) for (let c = area.left; c <= area.right; c++) add({ sheet, row: r, column: c });
  }
  return found;
}

// The workbook as it would be opened again after it was saved with these results.
function withResults(book: Workbook, { value }: Pick<Calculation, 'value'>): Workbook {
  const ops = book.sheets.map(({ grid }, sheet): Op => ({
    path: ['sheets', sheet, 'grid'],
    edit: { cells: [...grid.cells()].filter(([, , cell]) => cell.formula !== undefined).map(([row, column, cell]) => [row, column, { ...cell, value: value(sheet, row, column) }]) },
  }));
  return ops.reduce(apply, { ...book, calculation: { ...book.calculation, fullOnLoad: false } });
}

// An edit near a formula: of what it uses, of itself, or of the sheet around it.
function edit(book: Workbook, formulas: readonly Placed[], calculation: Calculation, step: number): Op {
  const { sheets, names } = book;
  const { sheet, row, column } = pick(formulas), grid = ['sheets', sheet, 'grid'];
  const { sheet: other, top, left, bottom, right } = pick([...calculation.precedents({ sheet, row, column }), { sheet, top: row, left: column, bottom: row, right: column }]);
  const input = [Math.min(top + random(Math.min(bottom - top + 1, 50)), 1_048_575), left + random(Math.min(right - left + 1, 10))];
  const value = () => pick([{ value: random(100) }, { value: random(1000) / 7 }, { value: 'text' }, { value: true }, null]);
  const kinds: (() => Op | false)[] = [
    () => other < sheets.length && { path: ['sheets', other, 'grid'], edit: { cells: [[...input, value()]] } },
    () => other < sheets.length && { path: ['sheets', other, 'grid'], edit: { cells: [[...input, value()]] } },
    () => ({ path: grid, edit: { cells: [[row, column, pick([{ value: 5 }, null, { formula: pick(formulas).text || '1' }])]] } }),
    () => ({ path: grid, edit: { [pick(['insert', 'delete'])]: 'rows', at: Math.max(0, row - random(5)), count: random(3) + 1 } }),
    () => ({ path: grid, edit: { [pick(['insert', 'delete'])]: 'columns', at: Math.max(0, column - random(3)), count: 1 } }),
    () => ({ path: grid, edit: { rows: { hidden: random(2) ? true : null }, at: Math.max(0, row - 3), count: 2 } }),
    () => ({ path: ['sheets'], move: random(sheets.length), count: 1, to: random(sheets.length) }),
    () => ({ path: ['sheets', sheet, 'name'], set: `New ${step}` }),
    () => sheets.length > 1 && { path: ['sheets'], at: random(sheets.length), remove: 1, insert: [] },
    () => names.length > 0 && { path: ['names', random(names.length), 'formula'], set: `'${sheets[0]!.name.replaceAll("'", "''")}'!$A$1:$B$${random(20) + 1}` },
    () => names.length > 0 && { path: ['names'], at: random(names.length), remove: 1, insert: [] },
  ];
  return pick(kinds)() || edit(book, formulas, calculation, step);
}

// As the commands do it: with a formula go the results that the file has of it in other cells.
function whole(op: Op, { sheets }: Workbook): readonly Op[] {
  if (!('edit' in op)) return [op];
  const index = op.path[1] as number, sheet = sheets[index]!, change = op.edit as GridEdit;
  if ('cells' in change) return putCells(index, sheet, change.cells);
  if (!('delete' in change) || !('at' in change)) return [op];
  const gone = spillsOf(sheet).filter(({ row, column }) => {
    const line = change.delete === 'rows' ? row : column;
    return line >= change.at && line < change.at + change.count;
  });
  return [...putCells(index, sheet, gone.map(({ row, column }) => [row, column, null])), op];
}

async function calculated(book: Workbook, all: boolean): Promise<Calculation> {
  const calculation = new Calculation(book, { all });
  await calculation.finish();
  return calculation;
}

async function tryOut(file: string, original: Workbook): Promise<void> {
  let book = original, calculation = await calculated(book, true);
  if (random(2) && !formulasOf(book).some(({ sheet, row, column }) => book.sheets[sheet]!.grid.cell(row, column)?.array)) {
    const before = calculation, leave = unsteady(book, before);
    book = withResults(book, { value: (...at) => before.value(...at) });
    calculation = await calculated(book, false);
    const lost = calculation.takeChanges().filter((cell) => !leave.has(nameOf(cell)));
    totals.wrong += lost.length;
    if (lost.length) console.log(`${file}: calculated again after opening it: ${lost.slice(0, 5).map(nameOf).join(' ')}`);
  }
  const shared = new SharedWorkbook(book), history: string[] = [];
  for (let step = 0; step < EDITS; step++) {
    const formulas = formulasOf(shared.document);
    if (!formulas.length) break;
    const next = edit(shared.document, formulas, calculation, step), isLocal = 'edit' in next && 'cells' in (next.edit as object) && formulas.length < 5000;
    const before = isLocal ? new Map(formulas.map((cell) => [nameOf(cell), show(calculation.value(cell.sheet, cell.row, cell.column))])) : undefined;
    let ops: readonly Op[];
    try {
      ({ ops } = shared.commit(whole(next, shared.document)));
    } catch {
      totals.refused++;
      continue;
    }
    history.push(JSON.stringify(next));
    totals.edits++;
    calculation.takeChanges();
    calculation.update(shared.document, ops);
    if (!random(3)) {                      // the next edit comes before this one has been calculated
      for (let slices = random(20); slices && !calculation.calculate(0); slices--);
      continue;
    }
    await calculation.finish();
    const told = new Set(calculation.takeChanges().map(nameOf));
    for (const cell of before ? formulasOf(shared.document) : []) {
      const old = before!.get(nameOf(cell));
      if (old === undefined || told.has(nameOf(cell)) || old === show(calculation.value(cell.sheet, cell.row, cell.column))) continue;
      if (totals.silent++ < 9) console.log(`${file} ${nameOf(cell)} changed and nobody was told, after ${history.at(-1)}`);
    }
  }
  await calculation.finish();
  const fresh = await calculated(shared.document, true);
  if (fresh.circular.size || calculation.circular.size) {
    totals.circular++;                     // their results depend on the order
    return;
  }
  const leave = unsteady(shared.document, fresh), wrong: string[] = [];
  for (const cell of formulasOf(shared.document)) {
    if (leave.has(nameOf(cell))) continue;
    totals.compared++;
    const ours = calculation.value(cell.sheet, cell.row, cell.column), right = fresh.value(cell.sheet, cell.row, cell.column);
    if (!same(ours, right)) wrong.push(`${nameOf(cell)} =${cell.text.slice(0, 120)}  gives ${show(ours).slice(0, 60)}, not ${show(right).slice(0, 60)}`);
  }
  totals.wrong += wrong.length;
  if (wrong.length) console.log(`${file}: ${wrong.length} wrong\n  ${wrong.slice(0, 4).join('\n  ')}\n  after ${history.join(' ').slice(0, 900)}`);
}

for (let tries = 0; totals.files < wanted && tries < wanted * 20; tries++) {
  const file = pick(files), path = join(root, file);
  if (statSync(path).size > 1_500_000) continue;
  let book: Workbook;
  try {
    book = await read(new Uint8Array(readFileSync(path)));
  } catch (error) {
    if (!(error instanceof DocumentError)) { totals.failed++; console.log(`${file} is not read: ${String(error).slice(0, 200)}`); }
    continue;                              // damaged, or encrypted
  }
  const count = formulasOf(book).length;
  if (!count || count > 30_000 || book.calculation.iterate) continue;
  totals.files++;
  if (named) console.error(file);
  try {
    await tryOut(file, book);
  } catch (error) {
    totals.failed++;
    console.log(`${file}: ${(error as Error).stack?.split('\n').slice(0, 5).join(' ')}`);
  }
}
console.log(totals);
if (totals.wrong || totals.silent || totals.failed) process.exitCode = 1;
