// Calculates a workbook and keeps up with its edits. Results are here, never in the document: ask `value` for what a cell
// shows. Until something has changed that is what the file had.
//
//   const calculation = new Calculation(workbook);
//   await calculation.finish();                  // loads the functions that are used, and calculates
//   calculation.value(0, 4, 2);
//   calculation.update(editedWorkbook, ops);     // marks what the edit reaches
//   while (!calculation.calculate(10)) await …;  // works for some 10 ms at a time
//
// The order comes from the schedule. What only shows while calculating (OFFSET, a branch of IF that is not taken) is dealt
// with there: reading a cell that is still to be calculated throws, and the formula waits for that one. If all that is
// left waits for others, they are followed one by one; whoever comes back to where it began is a circle.
import type { Op } from '../../core/document/op.ts';
import { isRichText, plainText } from '../../core/text/text.ts';
import type { CellRange, GridEdit } from '../grid.ts';
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { Cell, CellValue, Scalar, Workbook } from '../model.ts';
import { parseCell, parseRange } from '../refs.ts';
import { cellKey, PENDING, SheetValues, type Stored } from './cells.ts';
import { compile, type Context, crossing, type Program } from './compile.ts';
import { Directory, type FoundName, type FoundTable } from './directory.ts';
import { findFunction, isKnownFunction, loadFunctions } from './functions/index.ts';
import { type Formula, Graph, precedentsOf } from './graph.ts';
import { relativeKey } from './key.ts';
import { tryParse } from './parse.ts';
import { Schedule } from './schedule.ts';
import { roundAsShown } from './shown.ts';
import type { At, Book, Definition } from './signature.ts';
import { type Area, areaSize, CALC, contains, isCell, Lambda, Matrix, NAME, NUM, Reference, type Result, SPILL, VALUE, type Value } from './values.ts';

export interface CellAddress { readonly sheet: number; readonly row: number; readonly column: number }

// Thrown when a formula reads cells that are still to be calculated.
class NotYet {
  readonly area: Area;
  constructor(area: Area) {
    this.area = area;
  }
}

const LARGEST_SPILL = 2_000_000;
const MOST_SPILLS = 20;                    // of one formula in one go: it may be chasing its own cells

export class Calculation implements Book, Context {
  workbook: Workbook;
  sheets: SheetValues[] = [];
  readonly circular = new Set<Formula>();  // they depend on themselves: 0, unless the workbook iterates
  #directory!: Directory;
  #graph!: Graph;
  #schedule!: Schedule;
  #formulas: Map<number, Formula>[] = [];  // by sheet and cell, also in the cells they fill
  readonly #programs = new Map<string, Program>();
  readonly #texts = new Map<string, Program>(); // of formulas in strings
  readonly #remembered = new Map<string, { readonly version: number; readonly value: unknown }>();
  readonly #volatile = new Set<Formula>();
  readonly #blocked = new Set<Formula>();  // #SPILL!
  readonly #spills = new Map<Formula, number>();
  readonly #missing = new Set<string>();   // functions that are not loaded
  readonly #typed = new Set<string>();     // cells that got a value of their own where one had been spilled
  #changed = new Map<string, CellAddress>();
  #touched: CellAddress[] = [];            // edits from before everything was set up
  #work: Generator<void, void> | undefined;
  #built = false;
  #all: boolean;
  #peeking = false;                        // read old values instead of waiting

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
    const formula = this.#formulas[sheet]!.get(cellKey(row, column))!;
    return formula.previous[(row - formula.area.top) * (formula.area.right - formula.area.left + 1) + column - formula.area.left] ?? undefined;
  }

  // The range that the formula of this cell fills, or that this cell is filled with.
  filled(sheet: number, row: number, column: number): CellRange | undefined {
    const formula = this.#formulas[sheet]?.get(cellKey(row, column));
    return formula && !isCell(formula.area) ? formula.area : undefined;
  }

  get done(): boolean {
    return this.#built && !this.#work && !this.#schedule.dirty.size;
  }

  // Works until everything is calculated or the time is up, and says whether it is done.
  calculate(milliseconds = Infinity): boolean {
    this.#work ??= this.#run();
    const end = performance.now() + milliseconds;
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
    const affected = [...this.#each()].filter(({ program }) => names.some((name) => program!.functions.has(name)));
    this.#relink(() => affected);
    return affected.length > 0;
  }

  // The cells whose values changed since the last time this was asked.
  takeChanges(): CellAddress[] {
    const list = [...this.#changed.values()];
    this.#changed = new Map();
    return list;
  }

  // Every formula anew.
  recalculate(): void {
    if (!this.#built) this.#all = true;
    else for (const formula of this.#each()) this.#schedule.mark(formula);
    this.#work = undefined;
  }

  // The result of a formula that is in no cell: of a conditional format, a validation, a name. Its relative places are as
  // seen from `base`, and move with `at`.
  evaluate(text: string, at: At): Result;
  evaluate(text: string, at: CellAddress, base?: CellAddress): Value | Matrix;
  evaluate(text: string, at: CellAddress | At, base: CellAddress = at): Result {
    if ('book' in at) return this.#evaluateText(text, at, base);
    if (!this.#built) this.calculate();
    this.#peeking = true;
    try {
      const result = this.#evaluateText(text, { book: this, ...at, array: true }, base);
      if (!(result instanceof Reference)) return result instanceof Lambda ? CALC : result ?? null;
      const [area] = result.areas;
      return !area || result.areas.length > 1 ? VALUE : isCell(area) ? this.read(area.sheet, area.top, area.left) : this.matrix(area);
    } finally {
      this.#peeking = false;
    }
  }

  #evaluateText(text: string, at: At, base: { readonly row: number; readonly column: number }): Result {
    const key = `${at.sheet}!${relativeKey(text, base.row, base.column)}`;
    let program = this.#texts.get(key);
    if (!program) {
      program = compile(tryParse(text) ?? { type: 'error', value: '#NAME?' }, base, at.sheet, true, this);
      this.#texts.set(key, program);
    }
    return program.run(at);
  }

  // The cells and ranges that a formula looks at, and the formulas that look at a cell.
  precedents({ sheet, row, column }: CellAddress): Area[] {
    if (!this.#built) this.calculate();
    const formula = this.#formulas[sheet]?.get(cellKey(row, column));
    return formula ? [...precedentsOf(formula)] : [];
  }
  dependents({ sheet, row, column }: CellAddress): CellAddress[] {
    if (!this.#built) this.calculate();
    return [...this.#usersOf(sheet, row, column)].map((formula) => ({ sheet: formula.sheet, row: formula.row, column: formula.column }));
  }
  #usersOf(sheet: number, row: number, column: number): Set<Formula> {
    const found = new Set<Formula>();
    this.#graph.direct(sheet, row, column, (formula) => void found.add(formula));
    this.#graph.ranges(sheet, row, column, (range) => range.dependents.forEach((formula) => found.add(formula)));
    return found;
  }

  // ---- for the compiler and for functions ----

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

  each(area: Area, visit: (value: Value, row: number, column: number) => boolean | void): void {
    this.sheets[area.sheet]?.each(area.top, area.left, area.bottom, area.right, (stored, row, column) => {
      if (stored === PENDING && !this.#peeking) throw new NotYet(area);
      const value = stored === PENDING ? this.value(area.sheet, row, column) ?? null : stored;
      return value === null ? undefined : visit(value, row, column);
    });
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
  findName(name: string, sheet: number | undefined, book?: string): FoundName | undefined {
    return this.#directory.findName(name, sheet, book);
  }
  findTable(name: string): FoundTable | undefined {
    return this.#directory.findTable(name);
  }
  tableAt(sheet: number, row: number, column: number): FoundTable | undefined {
    return this.#directory.tableAt(sheet, row, column);
  }
  findFunction(name: string): Definition | undefined {
    const found = findFunction(name);
    if (!found && isKnownFunction(name)) this.#missing.add(name);
    return found;
  }
  spill(sheet: number, row: number, column: number): Area | undefined {
    const formula = this.#formulas[sheet]?.get(cellKey(row, column));
    return formula && isAt(formula, row, column) && formula.kind !== 'cell' ? formula.area : undefined;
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

  // ---- following edits ----

  // `workbook` is the document after `ops`.
  update(workbook: Workbook, ops: readonly Op[]): void {
    const before = this.workbook;
    this.workbook = workbook;
    this.#work = undefined;
    const edits: { readonly sheet: number; readonly cells: Extract<GridEdit, { cells: unknown }>['cells'] }[] = [];
    let rebuild = workbook.names !== before.names || workbook.calculation !== before.calculation || workbook.externals !== before.externals;
    let layout = false;
    for (const op of ops) {
      const [root, sheet, part] = op.path;
      if (root !== 'sheets') continue;
      const edit = 'edit' in op ? (op.edit as GridEdit) : undefined;
      if (part === 'grid' && edit && 'cells' in edit) edits.push({ sheet: sheet as number, cells: edit.cells });
      else if (part === 'filter' || (part === 'grid' && edit && ('rows' in edit || 'columns' in edit))) layout = true;
      else if (part === undefined || part === 'grid' || part === 'name' || part === 'tables') rebuild = true;
    }
    if (rebuild) {
      this.#built = false;
      this.#all = true;
      return;
    }
    if (!this.#built) {
      for (const { sheet, cells } of edits) for (const [row, column] of cells) this.#touched.push({ sheet, row, column });
      return;
    }
    this.#relink(() => {
      const list = edits.flatMap(({ sheet, cells }) => this.#edit(before, sheet, cells));
      if (layout) for (const formula of this.#each()) if (formula.program!.position) list.push(formula);
      return [...list, ...this.#volatile];
    });
  }

  // Changes formulas while nothing is waiting for its turn. `change` gives those that have to be calculated.
  #relink(change: () => readonly Formula[]): void {
    const waiting = this.#schedule.suspend();
    this.#schedule.newRound();
    const list = change();
    for (const formula of list) if (this.#isThere(formula)) this.#link(formula);
    for (const formula of [...waiting, ...list]) if (this.#isThere(formula)) this.#schedule.mark(formula);
    this.#work = undefined;
  }
  #isThere(formula: Formula): boolean {
    return this.#formulas[formula.sheet]!.get(cellKey(formula.row, formula.column)) === formula;
  }

  #edit(before: Workbook, sheet: number, cells: Extract<GridEdit, { cells: unknown }>['cells']): Formula[] {
    const list: Formula[] = [];
    const values = this.sheets[sheet]!, formulas = this.#formulas[sheet]!;
    for (const [row, column] of cells) {
      const cell = this.workbook.sheets[sheet]!.grid.cell(row, column), old = before.sheets[sheet]!.grid.cell(row, column);
      if (cell?.formula === old?.formula && cell?.value === old?.value && cell?.array === old?.array && cell?.table === old?.table) continue;
      const formula = formulas.get(cellKey(row, column));
      if (formula && isAt(formula, row, column)) this.#remove(formula);
      else if (formula) { // typed over what another formula spilled
        if (cell?.value === undefined && cell?.formula === undefined) continue;
        formulas.delete(cellKey(row, column));
        this.#typed.add(`${sheet}:${cellKey(row, column)}`);
        list.push(formula);
      }
      if (cell?.formula !== undefined || cell?.table) list.push(this.#place(sheet, row, column, cell));
      else values.set(row, column, plain(cell?.value));
      this.#schedule.touch(sheet, row, column);
      this.#noteChange(sheet, row, column);
      for (const other of this.#blocked) if (contains(other.wanted!, sheet, row, column)) list.push(other);
    }
    return list;
  }

  #remove(formula: Formula): void {
    this.#graph.remove(formula);
    for (const set of [this.#volatile, this.#blocked, this.circular]) set.delete(formula);
    this.#cellsOf(formula, (row, column) => this.#release(formula, row, column));
    this.#noteArea(formula.area);
  }

  // A cell that a formula no longer fills is empty again.
  #release(formula: Formula, row: number, column: number): void {
    const { sheet } = formula, key = cellKey(row, column);
    if (this.#formulas[sheet]!.get(key) !== formula) return;
    this.#formulas[sheet]!.delete(key);
    this.sheets[sheet]!.set(row, column, undefined);
    this.#schedule.touch(sheet, row, column);
  }

  #noteChange(sheet: number, row: number, column: number): void {
    this.#changed.set(`${sheet}:${row}:${column}`, { sheet, row, column });
  }
  #noteArea({ sheet, top, left, bottom, right }: Area): void {
    for (let row = top; row <= bottom; row++) for (let column = left; column <= right; column++) this.#noteChange(sheet, row, column);
  }

  // ---- setting up ----

  *#build(): Generator<void, void> {
    this.sheets = this.workbook.sheets.map(() => new SheetValues());
    this.#formulas = this.workbook.sheets.map(() => new Map());
    this.#directory = new Directory(this.workbook, (values) => this.sheets.push(values) - 1);
    this.#graph = new Graph();
    this.#schedule = new Schedule(this.#graph, (formula) => this.#hide(formula));
    for (const known of [this.#programs, this.#texts, this.#remembered, this.#volatile, this.#blocked, this.circular]) known.clear();
    let count = 0;
    for (const [index, { grid }] of this.workbook.sheets.entries()) {
      const values = this.sheets[index]!;
      for (const [row, column, cell] of grid.cells()) {
        if (cell.value !== undefined) values.set(row, column, plain(cell.value));
        if (cell.formula !== undefined || cell.table) this.#place(index, row, column, cell);
        if (++count % 2000 === 0) yield;
      }
    }
    const formulas = [...this.#each()];
    for (const formula of formulas) {
      this.#link(formula);
      if (++count % 200 === 0) yield;
    }
    this.#built = true;
    for (const formula of formulas) {
      const known = this.sheets[formula.sheet]!.get(formula.row, formula.column) !== undefined;
      if (this.#all || !known || formula.program!.volatile) this.#schedule.mark(formula);
      if (++count % 2000 === 0) yield;
    }
    for (const { sheet, row, column } of this.#touched) {
      this.#schedule.newRound();
      this.#schedule.touch(sheet, row, column);
      const formula = this.#formulas[sheet]?.get(cellKey(row, column));
      if (formula) this.#schedule.mark(formula);
    }
    this.#touched = [];
    this.#all = false;
  }

  // Each formula once, though it may fill many cells.
  *#each(): Generator<Formula> {
    for (const formulas of this.#formulas) for (const [key, formula] of formulas) if (key === cellKey(formula.row, formula.column)) yield formula;
  }

  #place(sheet: number, row: number, column: number, cell: Cell): Formula {
    const text = cell.table ? cell.table.range : cell.array;
    const range = (text === undefined ? undefined : parseRange(text)) ?? { top: row, left: column, bottom: row, right: column };
    const formula: Formula = {
      sheet, row, column, text: cell.formula ?? '',
      kind: cell.table ? 'table' : cell.dynamic ? 'spill' : cell.array === undefined ? 'cell' : 'array',
      ...(cell.table && { table: cell.table }),
      program: undefined, area: { sheet, ...range }, previous: [], dirty: false, pending: 0,
    };
    const formulas = this.#formulas[sheet]!;
    formulas.set(cellKey(row, column), formula);
    for (let r = range.top; r <= range.bottom; r++) {
      for (let c = range.left; c <= range.right; c++) if (!formulas.has(cellKey(r, c))) formulas.set(cellKey(r, c), formula);
    }
    return formula;
  }

  // Compiles a formula and makes the cells it uses lead to it.
  #link(formula: Formula): void {
    if (formula.program) this.#graph.remove(formula);
    formula.program = formula.table ? this.#tableProgram(formula) : this.#programOf(formula);
    this.#graph.add(formula);
    if (formula.program.volatile) this.#volatile.add(formula);
    else this.#volatile.delete(formula);
  }

  #programOf({ text, sheet, row, column, kind }: Formula): Program {
    // Names may be those of one sheet, and [Column] is of the table around the formula: these are not shared as widely.
    const where = text.includes('[') ? `${sheet}!${row}:${column}` : this.#directory.hasSheetNames ? `${sheet}!` : '';
    const key = `${kind === 'cell' ? '' : '{'}${where}${relativeKey(text, row, column)}`;
    let program = this.#programs.get(key);
    if (!program) {
      program = compile(tryParse(text) ?? { type: 'error', value: '#NAME?' }, { row, column }, sheet, kind !== 'cell', this);
      this.#programs.set(key, program);
    }
    return program;
  }

  // ---- calculating ----

  // Keeps the values a formula had, and puts in their place that they are not known.
  #hide(formula: Formula): void {
    const { area: { sheet, top, left, bottom, right } } = formula;
    const values = this.sheets[sheet]!;
    this.circular.delete(formula);
    if (values.get(formula.row, formula.column) !== PENDING) {
      formula.previous = [];
      for (let row = top; row <= bottom; row++) for (let column = left; column <= right; column++) formula.previous.push(values.get(row, column) as Value | undefined);
    }
    for (let row = top; row <= bottom; row++) {
      for (let column = left; column <= right; column++) if (this.#formulas[sheet]!.get(cellKey(row, column)) === formula) values.set(row, column, PENDING);
    }
  }

  *#run(): Generator<void, void> {
    if (!this.#built) yield* this.#build();
    this.#spills.clear();
    let count = 0;
    for (;;) {
      let formula: Formula | undefined;
      while ((formula = this.#schedule.next())) {
        const result = this.#calculate(formula);
        if (result instanceof NotYet) this.#schedule.wait(formula, this.#unknownIn(result.area));
        else this.#finish(formula, result);
        if (++count % 32 === 0) yield;
      }
      const [left] = this.#schedule.dirty;
      if (!left) break;
      yield* this.#follow(left);
    }
    if (this.circular.size && this.workbook.calculation.iterate) yield* this.#iterate();
  }

  #calculate({ program, sheet, row, column, kind }: Formula): Result | NotYet {
    try {
      const at: At = { book: this, sheet, row, column, array: kind !== 'cell' };
      const result = program!.run(at);
      return kind === 'cell' && result instanceof Reference ? crossing(result, at) : result instanceof Reference ? this.#matrixOf(result) : result;
    } catch (problem) {
      if (problem instanceof NotYet) return problem;
      if (problem instanceof RangeError) return NUM; // too deep a recursion, or too large an array
      throw problem;
    }
  }
  #matrixOf({ areas }: Reference): Value | Matrix {
    return areas.length !== 1 ? VALUE : isCell(areas[0]!) ? this.read(areas[0]!.sheet, areas[0]!.top, areas[0]!.left) : this.matrix(areas[0]!);
  }

  #unknownIn({ sheet, top, left, bottom, right }: Area): Formula[] {
    const found = new Set<Formula>();
    this.sheets[sheet]!.each(top, left, bottom, right, (value, row, column) => {
      if (value === PENDING) found.add(this.#formulas[sheet]!.get(cellKey(row, column))!);
    });
    return [...found];
  }

  // Calculates a formula after those it turns out to need. Used when every formula left waits for another one.
  *#follow(start: Formula): Generator<void, void> {
    const stack = [start];
    let path: Formula[] = [];              // of the stack, those that have been tried and wait for the ones after them
    while (stack.length) {
      const formula = stack.at(-1)!;
      if (!formula.dirty) {
        stack.pop();
        if (path.at(-1) === formula) path.pop();
        continue;
      }
      if (path.at(-1) !== formula) path.push(formula);
      const result = this.#calculate(formula);
      if (!(result instanceof NotYet)) this.#finish(formula, result);
      else {
        const needed = this.#unknownIn(result.area);
        const first = path.findIndex((one) => needed.includes(one));
        if (first < 0) stack.push(...needed.reverse());
        else {
          for (const one of path.slice(first)) {
            this.#finish(one, this.workbook.calculation.iterate ? one.previous[0] ?? 0 : 0);
            this.circular.add(one);
          }
          stack.length = stack.indexOf(path[first]!);
          path = path.slice(0, first);
        }
      }
      yield;
    }
  }

  // Calculates what is in circles, and what depends on it, over and over until it changes little.
  *#iterate(): Generator<void, void> {
    const { maxIterations = 100, maxChange = 0.001 } = this.workbook.calculation;
    const list = new Set(this.circular);
    for (const formula of list) this.#cellsOf(formula, (row, column) => this.#usersOf(formula.sheet, row, column).forEach((user) => list.add(user)));
    const order = [...list].sort((a, b) => a.sheet - b.sheet || a.row - b.row || a.column - b.column);
    for (let i = 0; i < maxIterations; i++) {
      let change = 0;
      for (const formula of order) {
        const values = this.sheets[formula.sheet]!;
        const old = values.get(formula.row, formula.column);
        const result = this.#calculate(formula) as Result;
        const value = this.#fitted(formula, result);
        this.#cellsOf(formula, (row, column) => values.set(row, column, value(row, column)));
        const now = values.get(formula.row, formula.column);
        if (now !== old) change = Math.max(change, typeof now === 'number' && typeof old === 'number' ? Math.abs(now - old) : Infinity);
        this.#noteChange(formula.sheet, formula.row, formula.column);
        yield;
      }
      if (change <= maxChange) break;
    }
  }

  // ---- results into cells ----

  #cellsOf({ area }: Formula, visit: (row: number, column: number) => void): void {
    for (let row = area.top; row <= area.bottom; row++) for (let column = area.left; column <= area.right; column++) visit(row, column);
  }

  #finish(formula: Formula, result: Result): void {
    const { sheet, kind, row, column } = formula;
    const values = this.sheets[sheet]!;
    if (kind === 'spill') return this.#spill(formula, result);
    if (kind === 'cell') {
      const value = this.#shown(formula, single(result));
      values.set(row, column, value);
      this.#schedule.complete(formula);
      if (value !== formula.previous[0]) this.#noteChange(sheet, row, column);
      return;
    }
    const value = this.#fitted(formula, result);
    this.#cellsOf(formula, (r, c) => {
      if (this.#formulas[sheet]!.get(cellKey(r, c)) === formula) values.set(r, c, value(r, c));
    });
    this.#schedule.complete(formula);
    this.#noteArea(formula.area);
  }

  // The value for each cell that the formula fills.
  #fitted(formula: Formula, result: Result): (row: number, column: number) => Value {
    const { top, left } = formula.area;
    if (!(result instanceof Matrix)) {
      const value = this.#shown(formula, single(result));
      return () => value;
    }
    if (formula.kind === 'cell') return () => this.#shown(formula, single(result));
    return (row, column) => this.#shown(formula, result.spread(row - top, column - left));
  }

  #shown({ sheet, row, column }: Formula, value: Value): Value {
    if (value === null) return 0;
    if (typeof value !== 'number' || !this.workbook.calculation.precisionAsDisplayed) return value;
    return roundAsShown(value, this.workbook.sheets[sheet]!.grid.cell(row, column)?.format?.number);
  }

  #spill(formula: Formula, result: Result): void {
    const { sheet, row, column, area: old } = formula;
    const values = this.sheets[sheet]!, formulas = this.#formulas[sheet]!;
    const matrix = result instanceof Matrix ? result : Matrix.column([single(result)]);
    let area: Area = { sheet, top: row, left: column, bottom: row + matrix.rows - 1, right: column + matrix.columns - 1 };
    let value = this.#fitted(formula, matrix);
    this.#blocked.delete(formula);
    delete formula.wanted;
    if (matrix.size === 0) [area, value] = [{ ...area, bottom: row, right: column }, () => CALC];
    else if (area.bottom >= MAX_ROWS || area.right >= MAX_COLUMNS || areaSize(area) > LARGEST_SPILL || !this.#isFree(formula, area)) {
      formula.wanted = area;
      this.#blocked.add(formula);
      [area, value] = [{ ...area, bottom: row, right: column }, () => SPILL];
    }
    // Those who use the cells it had are told first, then the ones it no longer has are emptied and the new ones filled.
    this.#schedule.complete(formula);
    this.#schedule.newRound();
    formula.area = area;
    this.#cellsOf({ ...formula, area: old }, (r, c) => {
      if (!contains(area, sheet, r, c)) this.#release(formula, r, c);
    });
    const spills = (this.#spills.get(formula) ?? 0) + 1;
    this.#spills.set(formula, spills);
    this.#cellsOf(formula, (r, c) => {
      values.set(r, c, value(r, c));
      if (contains(old, sheet, r, c)) return;
      formulas.set(cellKey(r, c), formula);
      if (spills < MOST_SPILLS) this.#schedule.touch(sheet, r, c);
    });
    this.#noteArea(old);
    this.#noteArea(area);
  }

  // Whether there is nothing else where a formula wants to put its values. The values that the file had there are its own.
  #isFree(formula: Formula, area: Area): boolean {
    const { sheet, row, column } = formula;
    const { grid } = this.workbook.sheets[sheet]!;
    const cached = parseRange(grid.cell(row, column)?.array ?? '');
    for (const [r, c, cell] of grid.cells(area)) {
      if (r === row && c === column) continue;
      const mine = cached && contains({ sheet, ...cached }, sheet, r, c) && !this.#typed.has(`${sheet}:${cellKey(r, c)}`);
      if (cell.formula !== undefined || cell.table || (cell.value !== undefined && !mine)) return false;
    }
    let free = true;
    if (!isCell(area)) this.#cellsOf({ ...formula, area }, (r, c) => (free &&= (this.#formulas[sheet]!.get(cellKey(r, c)) ?? formula) === formula));
    return free;
  }

  // ---- what-if tables ----

  // In each cell stands what a formula at the table's edge would give, if an input cell had the value at the head of the
  // row, and another that at the head of the column.
  #tableProgram(formula: Formula): Program {
    const { sheet, top, left, bottom, right } = formula.area;
    const { rowInput, columnInput } = formula.table!;
    const cellOf = (name: string | undefined): Area | undefined => {
      const cell = name === undefined ? undefined : parseCell(name);
      return cell && { sheet, top: cell.row, left: cell.column, bottom: cell.row, right: cell.column };
    };
    const inputs = { row: cellOf(rowInput), column: cellOf(columnInput) };
    const edges: Area[] = [{ sheet, top: top - 1, left: left - 1, bottom: top - 1, right }, { sheet, top: top - 1, left: left - 1, bottom, right: left - 1 }];
    const areas = [...edges, inputs.row, inputs.column].filter((area) => area !== undefined && area.top >= 0 && area.left >= 0) as Area[];
    return {
      run: () => (top < 1 || left < 1 || !(inputs.row || inputs.column) ? VALUE : this.#whatIf(formula, inputs.row, inputs.column)),
      precedents: [() => areas], volatile: false, position: false, functions: new Set(),
    };
  }

  #whatIf(formula: Formula, rowInput: Area | undefined, columnInput: Area | undefined): Matrix {
    const { sheet, top, left, bottom, right } = formula.area;
    const values = this.sheets[sheet]!;
    const inputs = [rowInput, columnInput].filter((area) => area !== undefined);
    const affected = new Set<Formula>();
    for (const { top: row, left: column } of inputs) this.#usersOf(sheet, row, column).forEach((user) => affected.add(user));
    affected.delete(formula);
    for (const one of affected) {
      this.#cellsOf(one, (row, column) => this.#usersOf(one.sheet, row, column).forEach((user) => user.kind !== 'table' && affected.add(user)));
    }
    const saved: (readonly [sheet: number, row: number, column: number, value: Stored])[] = [];
    const save = (at: number, row: number, column: number): void => void saved.push([at, row, column, this.sheets[at]!.get(row, column)]);
    for (const { top: row, left: column } of inputs) save(sheet, row, column);
    for (const one of affected) this.#cellsOf(one, (row, column) => save(one.sheet, row, column));
    const heads = { row: this.matrix({ sheet, top: top - 1, left, bottom: top - 1, right }), column: this.matrix({ sheet, top, left: left - 1, bottom, right: left - 1 }) };
    try {
      return Matrix.build(bottom - top + 1, right - left + 1, (r, c) => {
        if (rowInput) values.set(rowInput.top, rowInput.left, heads.row.at(0, c));
        if (columnInput) values.set(columnInput.top, columnInput.left, heads.column.at(r, 0));
        for (const one of affected) this.#cellsOf(one, (row, column) => this.sheets[one.sheet]!.set(row, column, PENDING));
        const row = rowInput && !columnInput ? top + r : top - 1, column = columnInput && !rowInput ? left + c : left - 1;
        return this.#demand(sheet, row, column);
      });
    } finally {
      for (const [at, row, column, value] of saved) this.sheets[at]!.set(row, column, value);
    }
  }

  // The value of a cell, calculating only what it takes.
  #demand(sheet: number, row: number, column: number): Value {
    const start = this.sheets[sheet]!.get(row, column) === PENDING ? this.#formulas[sheet]!.get(cellKey(row, column)) : undefined;
    const stack = start ? [start] : [];
    while (stack.length) {
      const formula = stack.at(-1)!;
      let result = this.#calculate(formula);
      if (result instanceof NotYet) {
        const needed = this.#unknownIn(result.area);
        if (!needed.some((one) => stack.includes(one))) {
          stack.push(...needed);
          continue;
        }
        result = 0;
      }
      const value = this.#fitted(formula, result);
      this.#cellsOf(formula, (r, c) => this.sheets[formula.sheet]!.set(r, c, value(r, c)));
      stack.pop();
    }
    return this.read(sheet, row, column);
  }
}

// ---- helpers ----

const isAt = (formula: Formula, row: number, column: number): boolean => formula.row === row && formula.column === column;

const plain = (value: CellValue | undefined): Scalar | undefined => (isRichText(value) ? plainText(value) : value);

function single(result: Result): Value {
  if (result instanceof Matrix) return result.size ? result.at(0, 0) : CALC;
  return result instanceof Lambda ? CALC : result instanceof Reference ? VALUE : result ?? null;
}
