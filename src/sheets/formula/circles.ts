// What is left when every formula that is still to be calculated waits for another one. Some of them are in a circle.
import type { Workbook } from '../model.ts';
import { eachCell } from './formulas.ts';
import { type Formula, Needs } from './graph.ts';
import type { Result } from './values.ts';
import type { WhatIfHost } from './whatif.ts';

const MOST_AT_ONCE = 1000;                 // of the formulas that another waits for

// What following a formula needs of a calculation.
export interface Steps {
  readonly calculate: (formula: Formula) => Result | Needs;
  readonly finish: (formula: Formula, result: Result) => void;
  readonly finishCircular: (formula: Formula) => void; // it depends on itself
  readonly isDue: (count: number) => boolean; // whether it is time to let others work
}

// Calculates a formula after those it turns out to need. Whoever comes back to where it began is in a circle.
export function* follow(start: Formula, { calculate, finish, finishCircular, isDue }: Steps): Generator<void, void> {
  const stack = [start];
  const tried: number[] = [];              // where in the stack those are that wait for the ones above them
  const place = new Map<Formula, number>(); // and where in `tried` a formula is
  const drop = (from: number): void => {
    for (const at of tried.splice(from)) place.delete(stack[at]!);
  };
  for (let count = 1; stack.length; count++) {
    const formula = stack.at(-1)!;
    if (!formula.dirty) {
      if (tried.at(-1) === stack.length - 1) drop(tried.length - 1);
      stack.pop();
      continue;
    }
    if (!place.has(formula)) place.set(formula, tried.push(stack.length - 1) - 1);
    const result = calculate(formula);
    if (!(result instanceof Needs)) finish(formula, result);
    else {
      const needed = result.formulas.slice(0, MOST_AT_ONCE);
      const first = Math.min(...needed.map((one) => place.get(one) ?? Infinity));
      if (first === Infinity) {
        for (const one of needed.reverse()) stack.push(one);
      } else {
        const bottom = tried[first]!;
        for (const at of tried.slice(first)) finishCircular(stack[at]!);
        drop(first);
        stack.length = bottom;
      }
    }
    if (isDue(count)) yield;
  }
}

// Calculates what is in circles, and what depends on it, over and over until it changes little. Gives each formula that it
// has calculated.
export function* iterate(circular: Iterable<Formula>, { maxIterations = 100, maxChange = 0.001 }: Workbook['calculation'], host: WhatIfHost): Generator<Formula, void> {
  const list = new Set(circular);
  for (const formula of list) eachCell(formula.area, (row, column) => { // grows
    for (const user of host.usersOf(formula.sheet, row, column)) list.add(user);
  });
  const order = [...list].sort((a, b) => a.sheet - b.sheet || a.row - b.row || a.column - b.column);
  for (let i = 0; i < maxIterations; i++) {
    let change = 0;
    for (const formula of order) {
      const { sheet, row, column, area } = formula, values = host.sheets[sheet]!, old = values.get(row, column), value = host.attempt(formula);
      if (value instanceof Needs) continue; // there are none by now
      eachCell(area, (r, c) => values.set(r, c, value(r, c)));
      const now = values.get(row, column);
      if (now !== old) change = Math.max(change, typeof now === 'number' && typeof old === 'number' ? Math.abs(now - old) : Infinity);
      yield formula;
    }
    if (change <= maxChange) break;
  }
}
