// Any function with any arguments: a value that a cell can hold comes out, and soon.
// FUZZ says how many calls of each function, SEED from which on.
import { expect, test } from 'vitest';
import { type Dice, random } from '../../../core/edit/testing.ts';
import { Calculation } from '../calculation.ts';
import { type Entries, workbookOf } from '../testing.ts';
import { isError, Matrix, type Value } from '../values.ts';
import { findFunction, functionNames, loadFunctions } from './index.ts';
import { fewestArguments, mostArguments } from '../signature.ts';

const RUNS = Number(process.env['FUZZ'] ?? 2), FIRST = Number(process.env['SEED'] ?? 1), SLOW = 5000; // milliseconds

const CELLS: Entries = {
  A1: 1, A2: 2.5, A3: -3, A4: 0, A5: 1e10, A6: 'x', A7: true, B1: 45000, B2: 45100, B3: 45400.5, B4: '2024-05-06', B5: { error: '#N/A' }, B6: '12', B7: '',
  C1: 'Name', C2: 'x', C3: 'y', C4: 'x', D1: 'Price', D2: 3, D3: 4, D4: 5, E1: 'Name', E2: 'x', F1: '=SUM(A1:A4)', F2: '=LAMBDA(x,x)', F3: '#=SEQUENCE(3,2)',
};
const ARGUMENTS = [
  '0', '1', '2', '3', '-1', '0.5', '0.05', '-0.3', '10', '12', '100', '365', '45000', '45400.5', '1E+300', '1E-300', '-1E+15', '2147483648', '99999999', '1.5', '7', '254',
  '""', '"a"', '"abc,def"', '"12"', '"2024-02-30"', '"*"', '"~"', '">1"', '"[$-407]yyyy"', '"0.00"', '"(a+)+$"', '"A1:B2"', '"1+2i"', '"FF"', '"10101"', '"m"', '"USD"', '"\u{1f600}\ud800"', 'REPT("ab",9000)',
  'TRUE', 'FALSE', '#N/A', '#DIV/0!', '', 'A1', 'A1:A4', 'A1:A7', 'A1:B3', 'B1:B3', 'B1:B7', 'C1:D4', 'C1:C4', 'D2:D4', 'E1:E2', 'H1:H9', 'A:A', '1:2', '(A1:A2,B2:B3)', 'F1', 'F2', 'F3#', 'Sheet1!A1:C1', 'XFD1048576',
  '{1,2,3}', '{1;2;3;4}', '{1,"a";TRUE,#N/A}', '{1,2;3,4}', '{4,2;1,3}', 'LAMBDA(x,x)', 'LAMBDA(x,y,x+y)', 'SUM', 'A1:A4>0', 'A1:A3*2', 'NOW()', 'SEQUENCE(40)', 'IF(A1:A3>0,A1:A3)',
];

// Some functions count up to a number that they are given.
const NUMBERS = ['0.001', '0.5', '1', '45000', '1E+7', '99999999', '1E+9', '2147483648', '1E+15', '1E+300', '1E-300', '-1E+9'];

// Of the processor, not on the clock: a busy server is no slow function.
const clock = (): number => process.cpuUsage().user / 1000;

const callOf = (name: string, dice: Dice): string => {
  const definition = findFunction(name)!, fewest = fewestArguments(definition), most = Math.min(mostArguments(definition), fewest + 5);
  const from = dice(3) ? ARGUMENTS : NUMBERS;
  return `${name}(${Array.from({ length: fewest + dice(most - fewest + 1) }, () => from[dice(from.length)]!).join(',')})`;
};

const isPossible = (value: Value): boolean =>
  value === null || typeof value === 'boolean' || (typeof value === 'number' ? Number.isFinite(value) : typeof value === 'string' ? value.length <= 32_767 : isError(value) && /^#[A-Z/0_]+[!?A]?$/.test(value.error));
function problemOf(result: unknown): string | undefined {
  if (!(result instanceof Matrix)) return isPossible(result as Value) ? undefined : `is ${String(result)}`;
  const rows = Math.min(result.rows, 50), columns = Math.min(result.columns, 20);
  if (!(result.rows >= 1 && result.columns >= 1)) return `has ${result.rows} × ${result.columns} values`;
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) if (!isPossible(result.at(row, column))) return `has ${String(result.at(row, column))} in it`;
  return undefined;
}

test(`each function ${RUNS} times`, { timeout: 60_000 + RUNS * 5000 }, async () => {
  await loadFunctions();
  const calculation = new Calculation(workbookOf({ Sheet1: CELLS })), problems: string[] = [], at = { sheet: 0, row: 20, column: 20 };
  await calculation.finish();
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    for (const [i, name] of functionNames().entries()) {
      const formula = callOf(name, random(seed * 1000 + i)), start = clock();
      try {
        const problem = problemOf(calculation.evaluate(formula, at)), took = clock() - start;
        if (problem) problems.push(`${formula} ${problem}`);
        if (took > SLOW) problems.push(`${formula} takes ${Math.round(took)} ms`);
      } catch (error) {
        problems.push(`${formula} throws ${String(error)} ${error instanceof Error ? error.stack?.split('\n')[1]?.trim() : ''}`);
      }
    }
  }
  expect(problems).toEqual([]);
});
