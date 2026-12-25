// Calculates a workbook and keeps up with its edits. Results are here, never in the document: ask `value` for what a cell
// shows. Until something has changed that is what the file had.
//
//   const calculation = new Calculation(workbook);
//   await calculation.finish();                  // loads the functions that are used, and calculates
//   calculation.value(0, 4, 2);
//   calculation.update(editedWorkbook, ops);     // marks what the edit reaches
//   while (!calculation.calculate(10)) await …;  // works for some 10 ms at a time
//
// A formula that changed makes those that use it dirty, and so on. Dirty formulas count how many of the cells and ranges
// they use are dirty too, and are calculated when none is left. What only shows while calculating (OFFSET, a branch of IF
// not taken) is dealt with there: reading a dirty cell throws, and the formula waits for that one. If all that is left waits
// for others, they are followed one by one; whoever comes back to where it began is a circle.
import type { Op } from '../../core/document/op.ts';
import { isRichText, plainText } from '../../core/text/text.ts';
import type { CellRange, Grid, GridEdit } from '../grid.ts';
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { Cell, Scalar, Sheet, Workbook } from '../model.ts';
import { cellName, parseCell, parseRange } from '../refs.ts';
import type { Node } from './ast.ts';
import { cellKey, PENDING, SheetValues, type Stored } from './cells.ts';
import { compile, type Context, crossing, type Program } from './compile.ts';
import { Directory } from './directory.ts';
import { findFunction, isKnownFunction, loadFunctions } from './functions/index.ts';
import { type Formula, Graph, precedentsOf } from './graph.ts';
import { relativeKey } from './key.ts';
import { tryParse } from './parse.ts';
import { roundAsShown } from './shown.ts';
import type { At, Book, Definition } from './signature.ts';
import {
  type Area, areaSize, CALC, contains, isCell, isError, Lambda, Matrix, NA, NAME, NUM, Reference, type Result, SPILL, VALUE, type Value,
} from './values.ts';

export interface CellAddress { readonly sheet: number; readonly row: number; readonly column: number }

// Thrown when a formula reads cells that are still to be calculated.
class NotYet {
  readonly area: Area;
  constructor(area: Area) {
    this.area = area;
  }
}

const LARGEST_SPILL = 4_000_000;

export class Calculation implements Book, Context {
  workbook: Workbook;
  sheets: SheetValues[] = [];
  // Cells whose value is not certain because they depend on themselves. They are 0, unless the workbook iterates.
  readonly circular = new Set<Formula>();
  #directory!: Directory;
  #graph!: Graph;
  #formulas: Map<number, Formula>[] = [];  // by sheet and cell, also for the cells they fill
  #programs = new Map<string, Program>();
  #texts = new Map<string, Program | undefined>(); // of formulas in strings
  #remembered = new Map<string, { readonly version: number; readonly value: unknown }>();
  #volatile = new Set<Formula>();
  #blocked = new Set<Formula>();           // #SPILL!
  #dirty = new Set<Formula>();
  #ready: Formula[] = [];                  // may be done, but look again
  #missing = new Set<string>();            // functions that are not loaded
  #changed = new Map<number, CellAddress>[] = [];
  #built = false;
  #work: Generator<void, void> | undefined;
  #round = 0;
  #peeking = false;                        // read old values instead of waiting
  readonly #all: boolean;

  // `all`: calculate every formula, though the file has results.
  constructor(workbook: Workbook, { all = false }: { readonly all?: boolean } = {}) {
    this.workbook = workbook;
    this.#all = all || workbook.calculation.fullOnLoad === true;
  }

  // ---- for whoever shows the workbook ----

  // What a cell holds: text without its formatting, the result of a formula, undefined if nothing. While calculating, the
  // value from before.
  value(sheet: number, row: number, column: number): Scalar | undefined {
    if (!this.#built) return plain(this.workbook.sheets[sheet]?.grid.cell(row, column)?.value);
    const stored = this.sheets[sheet]?.get(row, column);
    if (stored !== PENDING) return stored ?? undefined;
    const formula = this.#formulas[sheet]!.get(cellKey(row, column));
    return (formula && formula.row === row && formula.column === column ? formula.previous : undefined) ?? undefined;
  }

  // The range that an array formula in this cell fills, or that this cell is filled by.
  filled(sheet: number, row: number, column: number): CellRange | undefined {
    const formula = this.#formulas[sheet]?.get(cellKey(row, column));
    return formula && formula.kind !== 'cell' && !isCell(formula.area) ? formula.area : undefined;
  }

  get done(): boolean {
    return this.#built && this.#work === undefined && this.#dirty.size === 0;
  }

  // Works until everything is calculated or the time is up, and says whether it is done.
  calculate(milliseconds = Infinity): boolean {
    this.#work ??= this.#run();
    const end = milliseconds === Infinity ? Infinity : performance.now() + milliseconds;
    while (!this.#work.next().done) if (performance.now() >= end) return false;
    this.#work = undefined;
    return true;
  }

  // Calculates to the end, loading the functions it needs, and lets others work every few milliseconds.
  async finish(pause: () => Promise<unknown> = () => new Promise((resolve) => setTimeout(resolve))): Promise<void> {
    do while (!this.calculate(12)) await pause(); while (await this.load());
  }

  // Loads the functions that formulas use and that are not there yet. Says whether there is more to calculate now.
  async load(): Promise<boolean> {
    if (!this.#missing.size) return false;
    const names = [...this.#missing];
    await loadFunctions(names);
    this.#missing.clear();
    this.#programs.clear();
    this.#texts.clear();
    for (const formula of this.#each()) {
      if (!formula.program || !names.some((name) => formula.program!.functions.has(name))) continue;
      this.#link(formula);
      this.#mark(formula);
    }
    return this.#dirty.size > 0;
  }

  // The cells whose values changed since the last time this was asked.
  takeChanges(): CellAddress[] {
    const list = this.#changed.flatMap((cells) => [...cells?.values() ?? []]);
    this.#changed = [];
    return list;
  }

  // Follows an edit: `workbook` is the document after `ops`.
  update(workbook: Workbook, ops: readonly Op[]): void {
    const before = this.workbook;
    this.workbook = workbook;
    if (!this.#built) return void (this.#work = undefined);
    const edited = new Map<Sheet, (readonly [number, number, Cell | null])[]>();
    let moved = workbook.names !== before.names || workbook.calculation !== before.calculation || workbook.externals !== before.externals
      || workbook.sheets.length !== before.sheets.length;
    let layout = false;
    for (const { path, ...op } of ops) {
      if (path[0] !== 'sheets') continue;
      const sheet = workbook.sheets[path[1] as number];
      if (!sheet || path.length < 3) moved = true;
      else if (path[2] === 'grid') {
        const edit = 'edit' in op ? (op.edit as GridEdit) : undefined;
        if (edit && 'cells' in edit) edited.set(sheet, [...edited.get(sheet) ?? [], ...edit.cells]);
        else if (edit && ('rows' in edit || 'columns' in edit)) layout = true;
        else moved = true;
      } else if (path[2] === 'name' || path[2] === 'tables' || path[2] === 'id') moved = true;
      else if (path[2] === 'filter') layout = true;
    }
    if (moved) return this.#reset();
    for (const [sheet, cells] of edited) this.#edit(workbook.sheets.indexOf(sheet), cells);
    if (layout) for (const formula of this.#each()) if (formula.program?.position) this.#mark(formula);
    for (const formula of this.#volatile) this.#mark(formula);
    this.#work = undefined;
  }

  // Every formula anew.
  recalculate(): void {
    if (!this.#built) this.calculate();
    for (const formula of this.#each()) this.#mark(formula);
  }

  // The result of a formula that is in no cell: of a conditional format, a validation, a name. Its relative places are as
  // seen from `base`, and move with `at`.
  evaluate(text: string, at: CellAddress, base?: CellAddress): Value | Matrix;
  evaluate(text: string, at: At): Result;
  evaluate(text: string, at: CellAddress | At, base: CellAddress = at): Result {
    if ('book' in at) return this.#evaluateText(text, at, at);
    if (!this.#built) this.calculate();
    this.#peeking = true;
    try {
      const place: At = { book: this, sheet: at.sheet, row: at.row, column: at.column, array: true };
      const result = this.#evaluateText(text, place, base);
      const value = result instanceof Reference ? (result.areas.length === 1 ? this.#whole(result.areas[0]!) : VALUE) : result;
      return value instanceof Lambda ? CALC : value;
    } finally {
      this.#peeking = false;
    }
  }

  #whole(area: Area): Value | Matrix {
    return isCell(area) ? this.read(area.sheet, area.top, area.left) : this.matrix(area);
  }

  #evaluateText(text: string, at: At, base: { readonly row: number; readonly column: number }): Result {
    const key = `${at.sheet}!${relativeKey(text, base.row, base.column)}`;
    let program = this.#texts.get(key);
    if (!program && !this.#texts.has(key)) {
      const node = tryParse(text);
      program = node && compile(node, base, at.sheet, true, this);
      this.#texts.set(key, program);
    }
    return program ? guarded(program, at) : NAME;
  }

  // The cells and ranges a formula looks at, and the formulas that look at a cell.
  precedents({ sheet, row, column }: CellAddress): Area[] {
    if (!this.#built) this.calculate();
    const formula = this.#formulas[sheet]?.get(cellKey(row, column));
    return formula ? [...precedentsOf(formula)] : [];
  }
  dependents({ sheet, row, column }: CellAddress): CellAddress[] {
    if (!this.#built) this.calculate();
    const found = new Set<Formula>();
    this.#graph.direct(sheet, row, column, (formula) => found.add(formula));
    this.#graph.ranges(sheet, row, column, (node) => node.dependents.forEach((formula) => found.add(formula)));
    return [...found].map((formula) => ({ sheet: formula.sheet, row: formula.row, column: formula.column }));
  }

  // ---- for the compiler and functions ----

  get date1904(): boolean {
    return this.workbook.calculation.date1904 === true;
  }
  get sheetCount(): number {
    return this.workbook.sheets.length;
  }

  read(sheet: number, row: number, column: number): Value {
    const value = this.sheets[sheet]?.get(row, column);
    if (value !== PENDING) return value ?? null;
    if (this.#peeking) return this.value(sheet, row, column) ?? null;
    throw new NotYet({ sheet, top: row, left: column, bottom: row, right: column });
  }

  matrix(area: Area): Matrix {
    const values = this.sheets[area.sheet];
    const rows = area.bottom - area.top + 1, columns = area.right - area.left + 1;
    const height = Math.min(rows, Math.max(0, (values?.rows ?? 0) - area.top)), width = Math.min(columns, Math.max(0, (values?.columns ?? 0) - area.left));
    if (!height || !width) return new Matrix(rows, columns, [], 0, 0);
    const list = new Array<Value>(height * width).fill(null);
    this.each(area, (value, row, column) => void (list[(row - area.top) * width + column - area.left] = value));
    return new Matrix(rows, columns, list, height, width);
  }

  each(area: Area, visit: (value: Value, row: number, column: number) => boolean | void): void {
    this.sheets[area.sheet]?.each(area.top, area.left, area.bottom, area.right, (value, row, column) => {
      if (value !== PENDING) return value === null ? undefined : visit(value, row, column);
      if (!this.#peeking) throw new NotYet(area);
      const old = this.value(area.sheet, row, column);
      return old === undefined ? undefined : visit(old, row, column);
    });
  }

  remember<T>(area: Area, what: string, make: () => T): T {
    const key = `${what}:${area.sheet}:${area.top}:${area.left}:${area.bottom}:${area.right}`;
    const version = this.sheets[area.sheet]?.version(area.left, area.right) ?? 0;
    const known = this.#remembered.get(key);
    if (known?.version === version) return known.value as T;
    const value = make();
    this.#remembered.set(key, { version, value });
    return value;
  }

  sheetIndex(name: string, book?: string): number | undefined {
    return this.#directory.sheetIndex(name, book);
  }
  findName(name: string, sheet: number | undefined, book?: string) {
    return this.#directory.findName(name, sheet, book);
  }
  findTable(name: string) {
    return this.#directory.findTable(name);
  }
  tableAt(sheet: number, row: number, column: number) {
    return this.#directory.tableAt(sheet, row, column);
  }
  findFunction(name: string): Definition | undefined {
    const found = findFunction(name);
    if (!found && isKnownFunction(name)) this.#missing.add(name);
    return found;
  }
  spill(sheet: number, row: number, column: number): Area | undefined {
    const formula = this.#formulas[sheet]?.get(cellKey(row, column));
    return formula && formula.row === row && formula.column === column && formula.kind !== 'cell' ? formula.area : undefined;
  }
  formulaAt(sheet: number, row: number, column: number): string | undefined {
    return this.#formulas[sheet]?.get(cellKey(row, column))?.text;
  }
  hidden(sheet: number, row: number, filtered: boolean): boolean {
    const { grid, filter } = this.workbook.sheets[sheet] ?? {};
    if (!grid?.row(row)?.hidden) return false;
    if (!filtered) return true;
    const range = filter?.columns && parseRange(filter.range);
    return range !== undefined && row > range.top && row <= range.bottom;
  }

  // ---- setting up ----

  #reset(): void {
    this.#built = false;
    this.#work = undefined;
    this.#afresh = true;
  }
  #afresh = false;                         // the file's results no longer count

  *#build(): Generator<void, void> {
    this.sheets = this.workbook.sheets.map(() => new SheetValues());
    this.#formulas = this.workbook.sheets.map(() => new Map());
    this.#directory = new Directory(this.workbook, (values) => this.sheets.push(values) - 1);
    this.#graph = new Graph();
    this.#programs.clear();
    this.#texts.clear();
    this.#remembered.clear();
    for (const set of [this.#volatile, this.#blocked, this.#dirty, this.circular]) set.clear();
    this.#ready = [];
    let count = 0;
    for (const [index, { grid }] of this.workbook.sheets.entries()) {
      const values = this.sheets[index]!;
      for (const [row, column, cell] of grid.cells()) {
        if (cell.value !== undefined) values.set(row, column, plain(cell.value));
        if (cell.formula !== undefined || cell.table) this.#place(index, row, column, cell);
        if (++count % 2000 === 0) yield;
      }
    }
    for (const formula of [...this.#each()]) {
      this.#link(formula);
      if (++count % 200 === 0) yield;
    }
    this.#built = true;
    const everything = this.#all || this.#afresh;
    for (const formula of this.#each()) {
      if (everything || formula.program?.volatile || formula.previous === undefined) this.#mark(formula);
      if (++count % 2000 === 0) yield;
    }
  }

  // Each formula once, though it may fill many cells.
  *#each(): Generator<Formula> {
    for (const formulas of this.#formulas) for (const [key, formula] of formulas) if (key === cellKey(formula.row, formula.column)) yield formula;
  }

  #place(sheet: number, row: number, column: number, cell: Cell): Formula {
    const range = cell.table ? parseRange(cell.table.range) : cell.array === undefined ? undefined : parseRange(cell.array);
    const own: Area = { sheet, top: row, left: column, bottom: row, right: column };
    const formula: Formula = {
      sheet, row, column, text: cell.formula ?? '',
      kind: cell.table ? 'table' : cell.dynamic ? 'spill' : cell.array === undefined ? 'cell' : 'array',
      ...(cell.table && { table: cell.table }),
      program: undefined, area: range ? { sheet, ...range } : own,
      previous: plain(cell.value) as Scalar, dirty: false, pending: 0,
    };
    this.#own(formula);
    return formula;
  }

  #own({ sheet, area, row, column }: Formula, formula: Formula = this.#formulas[sheet]!.get(cellKey(row, column))!): void {
    void formula;
    void area;
  }

  // Compiles a formula and makes the cells it uses lead to it.
  #link(formula: Formula): void {
    this.#graph.remove(formula);
    formula.program = formula.table ? this.#tableProgram(formula) : this.#programOf(formula);
    this.#graph.add(formula);
    if (formula.program.volatile) this.#volatile.add(formula);
    else this.#volatile.delete(formula);
  }

  #programOf({ text, sheet, row, column, kind }: Formula): Program {
    const own = this.#directory.hasSheetNames || text.includes('[') ? `${sheet}!` : '';
    // In a table, a column by itself means that of the table the formula is in.
    const place = text.startsWith('[') || /[^\w\]'.]\[[^\d]/.test(text) ? `${row}:${column}` : '';
    const key = `${kind === 'cell' ? '' : '{'}${own}${place}${relativeKey(text, row, column)}`;
    let program = this.#programs.get(key);
    if (!program) {
      const node: Node = tryParse(text) ?? { type: 'error', value: '#NAME?' };
      program = compile(node, { row, column }, sheet, kind !== 'cell', this);
      this.#programs.set(key, program);
    }
    return program;
  }
}
