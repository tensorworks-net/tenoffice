// What becomes of formulas when rows or columns come or go, or when names and tables mean something else: a million of them are not
// set up anew for it. Most go along with what they use and keep their results. All that share a program and lie between the same
// two places where something changed have the same fate, so it is found out for one of them.
import type { Program, Spot } from './compile.ts';
import type { Formulas } from './formulas.ts';
import { type Formula, precedentsOf, sameArea } from './graph.ts';
import type { Lines } from './lines.ts';

export interface Rearranged {
  readonly lines: Lines | undefined;
  readonly isBack: boolean;                // see changes.ts
  readonly places: boolean;
  readonly hold: boolean;
  // The program of a formula like this one, by what the workbook says now in the cell where it is by now.
  readonly programOf: (formula: Formula, row: number, column: number) => Program | undefined;
}
export interface Fates {
  readonly anew: readonly Formula[];       // still as they were: they have to be taken out, and what is in their cells put in
  readonly calculate: readonly Formula[];  // the others whose results may be different now
}

// Some that share a program.
interface Fate {
  readonly to: number;                     // from this row (or column) on it is another
  readonly by: number;                     // how far they go
  readonly program: Program | undefined;   // without one they are to be read anew
  readonly calculate: boolean;
  readonly oneByOne: boolean;              // what each uses has to be looked at
}

// Tells all formulas where they are from now on, and what they are to calculate with, but for those that `apart` has.
export function rearranged(formulas: Formulas, apart: ReadonlySet<Formula>, { lines, isBack, places, hold, programOf }: Rearranged): Fates {
  const anew: Formula[] = [...apart], calculate: Formula[] = [], isRows = lines?.isRows ?? true;
  // The fates of the formulas of one sheet, by program and by the row (or column) where each begins.
  let sheet = -1, plans = new Map<Program, Plan>(), last: Program | undefined, plan: Plan | undefined, fate: Fate | undefined, from = 0;

  const areas = (formula: Formula, program: Program, row: number, column: number): 'same' | 'parted' | undefined => {
    const then = precedentsOf(formula), now = precedentsOf({ program, sheet: formula.sheet, row, column });
    if (then.length !== now.length) return undefined;
    let result: 'same' | 'parted' = 'same';
    for (const [i, area] of then.entries()) {
      const moved = lines ? lines.area(area) : area;
      if (!moved || !sameArea(moved, now[i]!)) return undefined;
      if (lines?.parts(area)) result = 'parted';
    }
    return result;
  };

  const fateOf = (formula: Formula, line: number): Fate => {
    const { program, row, column } = formula, { turns } = plan!;
    const to = turns[passed(turns, line)] ?? Infinity, isHere = formula.sheet === lines?.sheet;
    const by = isHere ? lines.landing(line) - line : 0, none: Fate = { to, by, program: undefined, calculate: true, oneByOne: false };
    if (!program || (isHere && lines.goes(line)) || (lines && !staysPut(formula, lines, isBack))) return none;
    const atRow = isRows ? row + by : row, atColumn = isRows ? column : column + by;
    const after = !program.named && (!lines || goesAlong(formula, lines, by)) ? program : programOf(formula, atRow, atColumn);
    if (!after) return none;
    const oneByOne = (lines !== undefined || places) && (program.loose || after.loose || (program.named && !hold));
    const found = areas(formula, after, atRow, atColumn);
    if (!found && !oneByOne) return none;
    return { to, by, oneByOne, program: after, calculate: found === 'parted' || (program.named && !hold) || (program.position && lines !== undefined) };
  };

  const visit = (formula: Formula): void => {
    const { program } = formula;
    if (apart.size && apart.has(formula)) return;
    if (formula.sheet !== sheet) [sheet, plans, last] = [formula.sheet, new Map(), undefined];
    if (program !== last || !plan) {
      last = program;
      plan = program && plans.get(program);
      if (!plan) plans.set(program!, (plan = { turns: turnsOf(program, formula.sheet, lines), fates: new Map() }));
      fate = undefined;
    }
    const line = isRows ? formula.row : formula.column;
    if (!fate || line < from || line >= fate.to) {
      from = plan.turns[passed(plan.turns, line) - 1] ?? -Infinity;
      fate = plan.fates.get(from);
      if (!fate) plan.fates.set(from, (fate = fateOf(formula, line)));
    }
    const after = fate.program;
    if (!after || (formula.several && lines?.parts(formula.several.area))) return void anew.push(formula);
    const row = isRows ? formula.row + fate.by : formula.row, column = isRows ? formula.column : formula.column + fate.by;
    const found = fate.oneByOne ? areas(formula, after, row, column) : 'same';
    if (!found) return void anew.push(formula);
    formula.program = after;
    if (fate.by) formula.moveTo(row, column);
    if (fate.calculate || found === 'parted') calculate.push(formula);
  };
  formulas.each(visit);
  return { anew, calculate };
}

// How many of these numbers, which are in order, are not above another one.
function passed(turns: readonly number[], line: number): number {
  let low = 0, high = turns.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (turns[middle]! <= line) low = middle + 1;
    else high = middle;
  }
  return low;
}

interface Plan {
  readonly turns: readonly number[];       // in order: from each of these rows (or columns) on, formulas have another fate
  readonly fates: Map<number, Fate>;
}

function turnsOf(program: Program | undefined, sheet: number, lines: Lines | undefined): readonly number[] {
  if (!lines) return [];
  const turns = new Set<number>(sheet === lines.sheet ? lines.turns : []);
  for (const spot of program?.spots ?? []) {
    if ((spot.sheet ?? sheet) !== lines.sheet) continue;
    for (const { at, isFixed } of linesOf(spot, lines)) if (!isFixed) for (const turn of lines.turns) turns.add(turn - at);
  }
  return [...turns].sort((a, b) => a - b);
}

// The rows (or columns) that a place names. `at` is how far away one is that is not fixed.
interface Named { readonly at: number; readonly isFixed: boolean }
function linesOf({ from, to, whole }: Spot, { isRows }: Lines): readonly Named[] {
  if (whole === (isRows ? 'columns' : 'rows')) return [];
  return [from, ...(to ? [to] : [])].map(({ row, column, fixedRow = false, fixedColumn = false }) => (isRows ? { at: row, isFixed: fixedRow } : { at: column, isFixed: fixedColumn }));
}

// Whether all that a formula names is as far from it as before, or fixed and where it was. `by`: how far it goes itself.
function goesAlong({ program, sheet, row, column }: Formula, lines: Lines, by: number): boolean {
  const own = lines.isRows ? row : column;
  return program!.spots.every((spot) => {
    const isThere = (spot.sheet ?? sheet) === lines.sheet;
    return linesOf(spot, lines).every(({ at, isFixed }) => {
      const line = isFixed ? at : own + at, moved = isThere ? lines.landing(line) - line : 0;
      return moved === (isFixed ? 0 : by) && !(isThere && lines.goes(line));
    });
  });
}

// Whether it is known where the ends of all ranges go: for a formula in the next row too, if that uses the next cell. That is not so
// for an end that goes itself, for the next one that stays takes its place. And when lines come back it depends on what was there
// before they went, of which only the text knows.
function staysPut({ program, sheet, row, column }: Formula, lines: Lines, isBack: boolean): boolean {
  if (isBack && program!.lost) return false;
  const own = lines.isRows ? row : column;
  return program!.spots.every((spot) => {
    if ((spot.sheet ?? sheet) !== lines.sheet) return true;
    const ends = linesOf(spot, lines).map(({ at, isFixed }) => ({ line: isFixed ? at : own + at, isFixed }));
    if (ends.some(({ line, isFixed }) => !isFixed && lines.goes(line))) return false;
    return !isBack || ends.length < 2 || !lines.touches(Math.min(ends[0]!.line, ends[1]!.line), Math.max(ends[0]!.line, ends[1]!.line));
  });
}
