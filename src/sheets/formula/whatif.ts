// What-if tables: in each cell stands what a formula at the table's edge would give, if an input cell had the value at the
// head of the row, and another that at the head of the column. LibreOffice has a function for each cell instead.
import { parseCell } from '../refs.ts';
import { PENDING, type SheetValues, type Stored } from './cells.ts';
import type { Program } from './compile.ts';
import { eachCell } from './formulas.ts';
import { type Formula, Needs } from './graph.ts';
import { type Area, Matrix, REF, VALUE, type Value } from './values.ts';

const OPERATIONS = 'MULTIPLE.OPERATIONS';

// What this needs of a calculation.
export interface WhatIfHost {
  readonly sheets: readonly SheetValues[];
  matrix(area: Area): Matrix;
  read(sheet: number, row: number, column: number): Value;
  formulaIn(sheet: number, row: number, column: number): Formula | undefined;
  usersOf(sheet: number, row: number, column: number): Iterable<Formula>;
  attempt(formula: Formula): Needs | ((row: number, column: number) => Value); // what it would put into its cells
}

export function tableProgram(formula: Formula, host: WhatIfHost): Program {
  const { sheet, top, left, bottom, right } = formula.area;
  const cellOf = (name: string | undefined): Area | undefined => {
    const cell = name === undefined ? undefined : parseCell(name);
    return cell && { sheet, top: cell.row, left: cell.column, bottom: cell.row, right: cell.column };
  };
  const { rowInput, columnInput } = formula.table!, row = cellOf(rowInput), column = cellOf(columnInput);
  const isLost = (rowInput !== undefined && !row) || (columnInput !== undefined && !column); // the input was deleted
  const edges: Area[] = [{ sheet, top: top - 1, left: left - 1, bottom: top - 1, right }, { sheet, top: top - 1, left: left - 1, bottom, right: left - 1 }];
  const areas = [...edges, row, column].filter((area) => area !== undefined && area.top >= 0 && area.left >= 0) as Area[];
  return {
    run: () => (isLost ? REF : top < 1 || left < 1 || !(row || column) ? VALUE : whatIf(formula, row, column, host)),
    precedents: [() => areas], volatile: false, foreign: false, position: false, functions: new Set(),
  };
}

function whatIf(formula: Formula, rowInput: Area | undefined, columnInput: Area | undefined, host: WhatIfHost): Matrix {
  const { sheet, top, left, bottom, right } = formula.area;
  const across = host.matrix({ sheet, top: top - 1, left, bottom: top - 1, right }), down = host.matrix({ sheet, top, left: left - 1, bottom, right: left - 1 });
  const inputs = [rowInput, columnInput].filter((area) => area !== undefined);
  return supposing(inputs, formula, host, (given) => Matrix.build(bottom - top + 1, right - left + 1, (r, c) => {
    const values = [...(rowInput ? [across.at(0, c)] : []), ...(columnInput ? [down.at(r, 0)] : [])];
    return given(values, sheet, rowInput && !columnInput ? top + r : top - 1, columnInput && !rowInput ? left + c : left - 1);
  }));
}

// Lets `ask` find out what a cell would show, given other values in some cells. Afterwards all is as it was. `asking` is
// the formula that wants to know.
export function supposing<T>(inputs: readonly Area[], asking: Formula | undefined, host: WhatIfHost, ask: (given: (values: readonly Value[], sheet: number, row: number, column: number) => Value) => T): T {
  const affected = new Set<Formula>();
  const affects = (sheet: number, row: number, column: number): void => {
    for (const user of host.usersOf(sheet, row, column)) if (user !== asking && user.kind !== 'table' && !user.program!.functions.has(OPERATIONS)) affected.add(user);
  };
  for (const { sheet, top, left } of inputs) affects(sheet, top, left);
  for (const one of affected) eachCell(one.area, (row, column) => affects(one.sheet, row, column)); // grows
  const saved: (readonly [sheet: number, row: number, column: number, value: Stored])[] = [];
  const save = (sheet: number, row: number, column: number): void => void saved.push([sheet, row, column, host.sheets[sheet]!.get(row, column)]);
  for (const { sheet, top, left } of inputs) save(sheet, top, left);
  for (const one of affected) eachCell(one.area, (row, column) => save(one.sheet, row, column));
  try {
    return ask((values, sheet, row, column) => {
      for (const one of affected) eachCell(one.area, (r, c) => host.sheets[one.sheet]!.set(r, c, PENDING));
      for (const [i, input] of inputs.entries()) host.sheets[input.sheet]!.set(input.top, input.left, values[i]!);
      return demand(sheet, row, column, host);
    });
  } finally {
    for (const [sheet, row, column, value] of saved) host.sheets[sheet]!.set(row, column, value);
  }
}

// The value of a cell, calculating only what it takes.
function demand(sheet: number, row: number, column: number, host: WhatIfHost): Value {
  const start = host.sheets[sheet]!.get(row, column) === PENDING ? host.formulaIn(sheet, row, column) : undefined;
  const stack = start ? [start] : [], waiting = new Set<Formula>();
  while (stack.length) {
    const formula = stack.at(-1)!, values = host.sheets[formula.sheet]!;
    if (values.get(formula.row, formula.column) === PENDING) {
      const value = host.attempt(formula);
      if (value instanceof Needs) {
        waiting.add(formula);
        if (!value.formulas.some((one) => waiting.has(one))) {
          for (const one of value.formulas) stack.push(one);
          continue;
        }
      }
      eachCell(formula.area, (r, c) => values.set(r, c, value instanceof Needs ? 0 : value(r, c))); // 0: it is in a circle
    }
    waiting.delete(formula);
    stack.pop();
  }
  return host.read(sheet, row, column);
}
