// The formulas of a workbook: where they are, which cells they fill, and what they have been compiled to.
import type { Cell, Workbook } from '../model.ts';
import { parseRange } from '../refs.ts';
import { cellKey, PENDING, SheetValues } from './cells.ts';
import type { Program } from './compile.ts';
import { type Formula, Graph } from './graph.ts';
import type { Area, Value } from './values.ts';

export class Formulas {
  readonly sheets: SheetValues[];          // the values of all cells; those of other workbooks come after the sheets
  readonly graph = new Graph();
  readonly volatile = new Set<Formula>();
  readonly #cells: Map<number, Formula>[]; // by sheet and cell, also in the cells they fill
  readonly #compile: (formula: Formula) => Program;

  constructor(workbook: Workbook, compile: (formula: Formula) => Program) {
    this.sheets = workbook.sheets.map(() => new SheetValues());
    this.#cells = workbook.sheets.map(() => new Map());
    this.#compile = compile;
  }

  // The formula in a cell, or the one that fills it.
  at(sheet: number, row: number, column: number): Formula | undefined {
    return this.#cells[sheet]?.get(cellKey(row, column));
  }
  // The formula that is in this very cell.
  in(sheet: number, row: number, column: number): Formula | undefined {
    const formula = this.at(sheet, row, column);
    return formula?.row === row && formula.column === column ? formula : undefined;
  }
  has(formula: Formula): boolean {
    return this.at(formula.sheet, formula.row, formula.column) === formula;
  }
  // Each formula once, though it may fill many cells.
  *[Symbol.iterator](): Generator<Formula> {
    for (const cells of this.#cells) for (const [key, formula] of cells) if (key === cellKey(formula.row, formula.column)) yield formula;
  }

  place(sheet: number, row: number, column: number, cell: Cell): Formula {
    const text = cell.table ? cell.table.range : cell.array;
    const range = (text === undefined ? undefined : parseRange(text)) ?? { top: row, left: column, bottom: row, right: column };
    const formula: Formula = {
      sheet, row, column, text: cell.formula ?? '',
      kind: cell.table ? 'table' : cell.dynamic ? 'spill' : cell.array === undefined ? 'cell' : 'array',
      ...(cell.table && { table: cell.table }),
      program: undefined, area: { sheet, ...range }, previous: [], dirty: false, pending: 0,
    };
    this.#cells[sheet]!.set(cellKey(row, column), formula);
    eachCell(formula.area, (r, c) => this.fill(formula, r, c));
    return formula;
  }
  // A cell belongs to a formula, unless it does already to one, or no longer.
  fill(formula: Formula, row: number, column: number): void {
    const cells = this.#cells[formula.sheet]!, key = cellKey(row, column);
    if (!cells.has(key)) cells.set(key, formula);
  }
  free(sheet: number, row: number, column: number): void {
    this.#cells[sheet]!.delete(cellKey(row, column));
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
    if (formula.program) this.unlink(formula);
    formula.program = undefined;
    this.link(formula);
  }
  unlink(formula: Formula): void {
    this.graph.remove(formula);
    this.volatile.delete(formula);
  }

  // Keeps the values a formula had, and puts in their place that they are not known.
  hide(formula: Formula): void {
    const values = this.sheets[formula.sheet]!;
    if (values.get(formula.row, formula.column) !== PENDING) {
      formula.previous = [];
      eachCell(formula.area, (row, column) => void formula.previous.push(values.get(row, column) as Value | undefined));
    }
    eachCell(formula.area, (row, column) => {
      if (this.at(formula.sheet, row, column) === formula) values.set(row, column, PENDING);
    });
  }

  // What a cell holds, or held before its formula had to be calculated again.
  value(sheet: number, row: number, column: number): Value | undefined {
    const value = this.sheets[sheet]?.get(row, column);
    if (value !== PENDING) return value;
    const { previous, area: { top, left, right } } = this.at(sheet, row, column)!;
    return previous[(row - top) * (right - left + 1) + column - left];
  }
}

export function eachCell({ top, left, bottom, right }: Area, visit: (row: number, column: number) => void): void {
  for (let row = top; row <= bottom; row++) for (let column = left; column <= right; column++) visit(row, column);
}
