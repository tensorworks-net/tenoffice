// The formulas of a workbook: where they are, which cells they fill, and what they have been compiled to.
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { Cell, Workbook } from '../model.ts';
import { Blocks, PENDING, SheetValues } from './cells.ts';
import type { Program } from './compile.ts';
import { Formula, Graph } from './graph.ts';
import type { Lines } from './lines.ts';
import { type Area, areaSize, isCell, type Value } from './values.ts';

const MOST_FILLED = 2 ** 22;               // cells, by all formulas that fill several: a few words of a file can ask for any number
const sizeOf = (area: Area): number => (isCell(area) ? 0 : areaSize(area));

export class Formulas {
  readonly sheets: SheetValues[];          // the values of all cells; those of other workbooks come after the sheets
  readonly graph = new Graph();
  readonly volatile = new Set<Formula>();
  readonly #cells: Blocks<Formula>[];      // of each sheet, also in the cells they fill
  readonly #compile: (formula: Formula) => Program;
  #filled = 0;

  constructor(workbook: Workbook, compile: (formula: Formula) => Program) {
    this.sheets = workbook.sheets.map(() => new SheetValues());
    this.#cells = workbook.sheets.map(() => new Blocks());
    this.#compile = compile;
  }

  // The formula in a cell, or the one that fills it.
  at(sheet: number, row: number, column: number): Formula | undefined {
    return this.#cells[sheet]?.get(row, column);
  }
  // The formula that is in this very cell.
  in(sheet: number, row: number, column: number): Formula | undefined {
    const formula = this.at(sheet, row, column);
    return formula?.row === row && formula.column === column ? formula : undefined;
  }
  has(formula: Formula): boolean {
    return this.at(formula.sheet, formula.row, formula.column) === formula;
  }
  // Sheet by sheet and row by row, each formula once, though it may fill many cells.
  *[Symbol.iterator](): Generator<Formula> {
    for (const cells of this.#cells) {
      const several = new Set<Formula>();
      for (const formula of cells) {
        if (formula.several && !isCell(formula.area)) {
          if (several.has(formula)) continue;
          several.add(formula);
        }
        yield formula;
      }
    }
  }
  // The same, column by column, which is quicker.
  each(visit: (formula: Formula) => void): void {
    for (const cells of this.#cells) {
      const several = new Set<Formula>();
      cells.each(0, 0, MAX_ROWS - 1, MAX_COLUMNS - 1, (formula) => void (formula.several ? several.add(formula) : visit(formula)));
      several.forEach(visit);
    }
  }

  // Rows or columns came or went, and what is in them with them. Each formula has to be told itself where it is by then, and those
  // that this gives have to be linked again.
  move(lines: Lines): Formula[] {
    this.sheets[lines.sheet]!.move(lines);
    this.#cells[lines.sheet]!.move(lines);
    return this.graph.move(lines);
  }

  place(sheet: number, row: number, column: number, cell: Cell): Formula {
    const formula = new Formula(sheet, row, column, cell);
    this.#cells[sheet]!.set(row, column, formula);
    const { several } = formula;
    if (!several) return formula;
    const { area } = several;
    several.area = { sheet, top: row, left: column, bottom: row, right: column };
    if (this.mayFill(formula, area)) this.spread(formula, area); // else the others keep the values that the file has for them
    eachCell(several.area, (r, c) => this.fill(formula, r, c));
    return formula;
  }
  // A cell belongs to a formula, unless it does already to one, or no longer.
  fill(formula: Formula, row: number, column: number): void {
    const cells = this.#cells[formula.sheet]!;
    if (!cells.get(row, column)) cells.set(row, column, formula);
  }
  mayFill(formula: Formula, area: Area): boolean {
    return this.#filled - sizeOf(formula.area) + sizeOf(area) <= MOST_FILLED;
  }
  // From now on it is this area that the formula fills. Which cells are free for it is for others to say.
  spread(formula: Formula, area: Area): void {
    if (!formula.several) return;
    this.#filled += sizeOf(area) - sizeOf(formula.area);
    formula.several.area = area;
  }
  free(sheet: number, row: number, column: number): void {
    this.#cells[sheet]!.set(row, column, undefined);
  }

  compile(formula: Formula): Program {
    return (formula.program ??= this.#compile(formula));
  }
  // Makes the cells that a formula uses lead to it.
  link(formula: Formula): void {
    this.compile(formula);
    this.graph.add(formula);
    if (formula.program!.volatile) this.volatile.add(formula);
  }
  relink(formula: Formula): void {
    this.unlink(formula);
    formula.program = undefined;
    this.link(formula);
  }
  unlink(formula: Formula): void {
    this.graph.remove(formula);
    this.volatile.delete(formula);
  }

  // Keeps the values a formula had, and puts in their place that they are not known.
  hide(formula: Formula): void {
    const values = this.sheets[formula.sheet]!, known = values.get(formula.row, formula.column), { several } = formula;
    if (!several) {
      if (known === PENDING) return;
      formula.previous = known;
      values.set(formula.row, formula.column, PENDING);
      return;
    }
    if (known !== PENDING) {
      const previous: (Value | undefined)[] = [];
      eachCell(formula.area, (row, column) => void previous.push(values.get(row, column) as Value | undefined));
      several.previous = previous;
    }
    eachCell(formula.area, (row, column) => {
      if (this.at(formula.sheet, row, column) === formula) values.set(row, column, PENDING);
    });
  }

  // What a cell holds, or held before its formula had to be calculated again.
  value(sheet: number, row: number, column: number): Value | undefined {
    const value = this.sheets[sheet]?.get(row, column);
    if (value !== PENDING) return value;
    const { previous, several } = this.at(sheet, row, column)!;
    if (!several) return previous;
    const { top, left, right } = several.area;
    return several.previous[(row - top) * (right - left + 1) + column - left];
  }
}

export function eachCell({ top, left, bottom, right }: Area, visit: (row: number, column: number) => void): void {
  for (let row = top; row <= bottom; row++) for (let column = left; column <= right; column++) visit(row, column);
}
