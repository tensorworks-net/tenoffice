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
import { formatAt } from '../format.ts';
import { type CellRange, MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { CellValue, Scalar, Workbook } from '../model.ts';
import { parseRange } from '../refs.ts';
import type { Node } from './ast.ts';
import { PENDING, type SheetValues } from './cells.ts';
import { type Changes, type CellEdits, changesOf } from './changes.ts';
import { compile, type Context, crossing, type Program } from './compile.ts';
import { Directory, type FoundName, type FoundTable } from './directory.ts';
import { findFunction, isKnownFunction, loadFunctions } from './functions/index.ts';
import { eachCell, Formulas } from './formulas.ts';
import { type Formula, NOTHING, precedentsOf } from './graph.ts';
import { relativeKey } from './key.ts';
import { type CellAddress, LastResults } from './moves.ts';
import { tryParse } from './parse.ts';
import { Schedule } from './schedule.ts';
import { roundAsShown } from './shown.ts';
import type { At, Book, Definition } from './signature.ts';
import { type Area, areaSize, CALC, contains, isCell, isTooMuch, Lambda, Matrix, NUM, Reference, type Result, SPILL, VALUE, type Value } from './values.ts';
import { supposing, tableProgram, type WhatIfHost } from './whatif.ts';

export type { CellAddress } from './moves.ts';

// Thrown when a formula reads cells that are still to be calculated.
class NotYet {
  readonly area: Area;
  constructor(area: Area) {
    this.area = area;
  }
}

const LARGEST_SPILL = 2_000_000;
const MOST_AT_ONCE = 1000;                 // of the formulas that another waits for
const MOST_TEXTS = 10_000;                 // to be kept compiled: INDIRECT can make any number
const MOST_REMEMBERED = 200_000;
const LATE = ['OFFSET', 'INDIRECT'];       // functions that find out where to look
const MOST_SPILLS = 20;                    // of one formula in one go: it may be chasing its own cells

export class Calculation implements Book, Context, WhatIfHost {
  workbook: Workbook;
  readonly circular = new Set<Formula>();  // they depend on themselves: 0, unless the workbook iterates
  #directory!: Directory;
  #schedule!: Schedule;
  #formulas: Formulas;
  readonly #programs = new Map<string, Program>();
  readonly #texts = new Map<string, Program>(); // of formulas in strings
  #parsed: { readonly text: string; readonly node: Node | undefined } | undefined; // the last: files may have one text in cell after cell
  readonly #remembered = new Map<string, { readonly version: number; readonly value: unknown }>();
  readonly #blocked = new Set<Formula>();  // #SPILL!
  readonly #spills = new Map<Formula, number>();
  #spread = false;                         // something was spilled into new cells
  readonly #missing = new Set<string>();   // functions that are not loaded
  readonly #typed = new Set<number>();     // cells that got a value of their own where one had been spilled
  readonly #changed = new Set<number>();
  #isSameElsewhere = false;                // names, tables and sheets are as they were when the programs were made
  #touched: CellAddress[] = [];            // edits from before everything was set up
  #last: LastResults | undefined;          // of before the workbook was rearranged, until everything is set up again
  #until = Infinity;                       // when to leave the rest of the work for later
  #work: Generator<void, void> | undefined;
  #placed = false;                         // all formulas are there, but may still wait for their functions
  #built = false;
  #all: boolean;
  #peeking = false;                        // read old values instead of waiting

  // `all`: calculate every formula, though the file has results.
  constructor(workbook: Workbook, { all = false }: { readonly all?: boolean } = {}) {
    this.workbook = workbook;
    this.#formulas = this.#noFormulas();
    this.#all = all || workbook.calculation.fullOnLoad === true;
  }

  // ---- for whoever shows the workbook ----

  // What a cell holds: text without its formatting, the result of a formula, undefined if nothing. While calculating, the
  // value from before.
  value(sheet: number, row: number, column: number): Scalar | undefined {
    if (!this.#built) {
      const cell = this.workbook.sheets[sheet]?.grid.cell(row, column);
      return (cell?.value !== undefined && cell.formula === undefined && !cell.table ? undefined : this.#last?.value(sheet, row, column)) ?? plain(cell?.value);
    }
    return this.#formulas.value(sheet, row, column) ?? undefined;
  }

  // The range that the formula of this cell fills, or that this cell is filled with.
  filled(sheet: number, row: number, column: number): CellRange | undefined {
    const area = this.#built ? this.#formulas.at(sheet, row, column)?.area : this.#last?.areaAt(sheet, row, column);
    return area && !isCell(area) ? area : undefined;
  }

  get done(): boolean {
    return this.#built && !this.#work && !this.#schedule.dirty.size;
  }

  // Works until everything is calculated or the time is up, and says whether it is done. As long as formulas need functions
  // that are not loaded nothing is calculated, and values stay as they are: ask `load` after this.
  calculate(milliseconds = Infinity): boolean {
    this.#work ??= this.#run();
    this.#until = performance.now() + milliseconds;
    while (!this.#work.next().done) if (performance.now() >= this.#until) return false;
    this.#work = undefined;
    return true;
  }

  // Calculates to the end, loading the functions it needs, and lets others work every few milliseconds.
  async finish(pause: () => Promise<unknown> = () => new Promise((resolve) => setTimeout(resolve))): Promise<void> {
    do while (!this.calculate(12)) await pause(); while (await this.load());
  }

  // Loads the functions that formulas use and that are not there yet. Says whether there were any: then there may be more to
  // calculate, and what `evaluate` gave may be different now.
  async load(): Promise<boolean> {
    if (!this.#missing.size) return false;
    const names = [...this.#missing];
    await loadFunctions(names);
    for (const known of [this.#missing, this.#programs, this.#texts]) known.clear();
    const affected = [...this.#formulas].filter(({ program }) => program && names.some((name) => program.functions.has(name)));
    if (this.#built) this.#relink(() => affected);
    else for (const formula of affected) formula.program = undefined;
    this.#work = undefined;
    return true;
  }

  // The cells whose values changed since the last time this was asked.
  takeChanges(): CellAddress[] {
    const list = Array.from(this.#changed, cellOf);
    this.#changed.clear();
    return list;
  }

  // Every formula anew, but for those that would lose what the file says.
  recalculate(): void {
    if (!this.#built) this.#all = true;
    else for (const formula of this.#formulas) if (!formula.program!.foreign) this.#schedule.mark(formula);
    this.#work = undefined;
  }

  // The result of a formula that is in no cell: of a conditional format, a validation, a name. Its relative places are as
  // seen from `base`, and move with `at`.
  evaluate(text: string, at: At): Result;
  evaluate(text: string, at: CellAddress, base?: CellAddress): Value | Matrix;
  evaluate(text: string, at: CellAddress | At, base: CellAddress = at): Result {
    if ('book' in at) return this.#evaluateText(text, at, base);
    return this.#peek(text, at, base, (result) => {
      if (!(result instanceof Reference)) return result instanceof Lambda || (result instanceof Matrix && !result.size) ? CALC : result ?? null;
      const [area] = result.areas;
      return !area || result.areas.length > 1 ? VALUE : isCell(area) ? this.read(area.sheet, area.top, area.left) : this.matrix(area);
    });
  }

  // Where that is what a formula calls 'A1:B2', 'Sheet1!A1', 'Total' or 'Table1[Price]'. Nowhere if it is not a place.
  areasOf(text: string, at: CellAddress): readonly Area[] {
    return this.#peek(text, at, at, (result) => (result instanceof Reference ? result.areas : []));
  }

  // What a part of the formula in this cell comes to: a place if `asPlace`, else its values. `array`: it computes with all
  // values of a range, see compile.ts.
  resultOf(part: Node, at: CellAddress, array: boolean, asPlace: boolean): Value | Matrix | Reference {
    const where: At = { book: this, sheet: at.sheet, row: at.row, column: at.column, array };
    return this.#peeked(() => {
      const result = compile(part, at, at.sheet, array, this).run(where);
      if (!(result instanceof Reference)) return result instanceof Lambda ? CALC : result ?? null;
      return asPlace ? result : array ? this.#matrixOf(result) : crossing(result, where);
    });
  }

  #peek<T>(text: string, at: CellAddress, base: CellAddress, look: (result: Result) => T): T {
    return this.#peeked(() => look(this.#evaluateText(text, { book: this, ...at, array: true }, base)));
  }
  // Values that are still to be calculated are what they were before.
  #peeked<T>(look: () => T): T {
    if (!this.#built) this.calculate();
    this.#peeking = true;
    try {
      return look();
    } finally {
      this.#peeking = false;
    }
  }

  #evaluateText(text: string, at: At, base: { readonly row: number; readonly column: number }): Result {
    const key = `${at.sheet}!${relativeKey(text, base.row, base.column)}`;
    let program = this.#texts.get(key);
    if (!program) {
      if (this.#texts.size >= MOST_TEXTS) this.#texts.clear();
      program = compile(tryParse(text), base, at.sheet, true, this);
      this.#texts.set(key, program);
    }
    return program.run(at);
  }

  // The cells and ranges that a formula looks at, and the formulas that look at a cell.
  precedents({ sheet, row, column }: CellAddress): Area[] {
    if (!this.#built) this.calculate();
    const formula = this.#formulas.at(sheet, row, column);
    return formula ? [...precedentsOf(formula)] : [];
  }
  dependents({ sheet, row, column }: CellAddress): CellAddress[] {
    if (!this.#built) this.calculate();
    return [...this.usersOf(sheet, row, column)].map((formula) => ({ sheet: formula.sheet, row: formula.row, column: formula.column }));
  }
  usersOf(sheet: number, row: number, column: number): Set<Formula> {
    const found = new Set<Formula>();
    this.#formulas.graph.direct(sheet, row, column, (formula) => void found.add(formula));
    this.#formulas.graph.ranges(sheet, row, column, (range) => range.dependents.forEach((formula) => found.add(formula)));
    return found;
  }

  // ---- for the compiler and for functions ----

  get sheets(): readonly SheetValues[] {
    return this.#formulas.sheets;
  }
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
    if (this.#remembered.size >= MOST_REMEMBERED) this.#remembered.clear();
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
    const formula = this.#formulas.in(sheet, row, column);
    return formula?.kind === 'cell' ? undefined : formula?.area;
  }
  formulaAt(sheet: number, row: number, column: number): string | undefined {
    const formula = this.#formulas.at(sheet, row, column);
    return formula?.kind === 'spill' && formula !== this.#formulas.in(sheet, row, column) ? undefined : formula?.text;
  }
  hidden(sheet: number, row: number, filtered: boolean): boolean {
    const { grid, filter, tables = [] } = this.workbook.sheets[sheet] ?? {};
    // Once something on a sheet is filtered, all of its hidden rows count as hidden by a filter.
    return grid?.row(row)?.hidden === true && (!filtered || [filter, ...tables.map((table) => table.filter)].some((one) => Object.values(one?.columns ?? {}).some(({ type }) => type !== 'none')));
  }

  // ---- following edits ----

  // `workbook` is the document after `ops`.
  update(workbook: Workbook, ops: readonly Op[]): void {
    const before = this.workbook, changes = changesOf(before, workbook, ops);
    this.workbook = workbook;
    this.#work = undefined;
    if (changes.rebuild) this.#rearrange(ops, changes);
    if (!this.#built) {
      this.#placed = false;
      this.#touched = [...this.#touched.flatMap((cell) => changes.moves.cell(cell) ?? []), ...changes.touched];
      for (const cell of changes.touched) if (workbook.sheets[cell.sheet]!.grid.cell(cell.row, cell.column)?.value !== undefined) this.#typed.add(keyOf(cell));
      return;
    }
    this.#relink(() => {
      const list = changes.edits.flatMap(({ sheet, cells }) => this.#edit(before, sheet, cells));
      if (changes.layout) for (const formula of this.#formulas) if (formula.program!.position) list.push(formula);
      return [...list, ...this.#formulas.volatile];
    });
  }

  // Everything will be set up anew when there is time. What is known already goes along.
  #rearrange(ops: readonly Op[], { hold, tables, names, moves }: Changes): void {
    if (this.#built) this.#last = new LastResults(this.#formulas, new Set([...this.circular, ...this.#blocked]));
    else if (!this.#last) this.#all = true; // the results that the file has are of other places
    this.#last?.add(ops, hold, tables);
    this.#isSameElsewhere = names && (this.#built || this.#isSameElsewhere);
    this.#built = this.#placed = false;
    for (const cells of [this.#changed, this.#typed]) {
      const moved = Array.from(cells, (key) => moves.cell(cellOf(key)));
      cells.clear();
      for (const cell of moved) if (cell) cells.add(keyOf(cell));
    }
  }

  // Changes formulas while nothing is waiting for its turn. `change` gives those that have to be calculated.
  #relink(change: () => readonly Formula[]): void {
    const waiting = this.#schedule.suspend();
    this.#schedule.newRound();
    const list = change();
    for (const formula of list) if (this.#formulas.has(formula)) this.#formulas.relink(formula);
    for (const formula of [...waiting, ...list]) if (this.#formulas.has(formula)) this.#schedule.mark(formula);
  }

  #edit(before: Workbook, sheet: number, cells: CellEdits): Formula[] {
    const list: Formula[] = [];
    for (const [row, column] of cells) {
      const cell = this.workbook.sheets[sheet]!.grid.cell(row, column), old = before.sheets[sheet]!.grid.cell(row, column);
      if (cell?.formula === old?.formula && cell?.value === old?.value && cell?.array === old?.array && cell?.table === old?.table) continue;
      const formula = this.#formulas.at(sheet, row, column);
      if (formula && formula === this.#formulas.in(sheet, row, column)) this.#remove(formula);
      else if (formula) { // typed over what another formula spilled
        if (cell?.value === undefined && cell?.formula === undefined) continue;
        this.#formulas.free(sheet, row, column);
        this.#typed.add(keyOf({ sheet, row, column }));
        list.push(formula);
      }
      if (cell?.formula !== undefined || cell?.table) list.push(this.#formulas.place(sheet, row, column, cell));
      else this.sheets[sheet]!.set(row, column, plain(cell?.value));
      this.#schedule.touch(sheet, row, column);
      this.#noteChange(sheet, row, column);
      for (const other of this.#blocked) if (contains(other.wanted!, sheet, row, column)) list.push(other);
    }
    return list;
  }

  #remove(formula: Formula): void {
    this.#formulas.unlink(formula);
    for (const set of [this.#blocked, this.circular]) set.delete(formula);
    eachCell(formula.area, (row, column) => this.#release(formula, row, column));
    this.#noteArea(formula.area);
    this.#formulas.spread(formula, { sheet: formula.sheet, top: formula.row, left: formula.column, bottom: formula.row, right: formula.column });
  }

  // A cell that a formula no longer fills is empty again.
  #release(formula: Formula, row: number, column: number): void {
    const { sheet } = formula;
    if (this.#formulas.at(sheet, row, column) !== formula) return;
    this.#formulas.free(sheet, row, column);
    this.sheets[sheet]!.set(row, column, undefined);
    this.#schedule.touch(sheet, row, column);
  }

  #noteChange(sheet: number, row: number, column: number): void {
    this.#changed.add(keyOf({ sheet, row, column }));
  }
  #noteArea(area: Area): void {
    eachCell(area, (row, column) => this.#noteChange(area.sheet, row, column));
  }

  // ---- setting up ----

  #noFormulas(): Formulas {
    return new Formulas(this.workbook, (formula) => (formula.table ? tableProgram(formula, this) : this.#programOf(formula)));
  }

  *#place(): Generator<void, void> {
    this.#formulas = this.#noFormulas();
    this.#directory = new Directory(this.workbook, (values) => this.#formulas.sheets.push(values) - 1);
    this.#schedule = new Schedule(this.#formulas.graph, (formula) => {
      this.circular.delete(formula);
      this.#formulas.hide(formula);
    });
    if (!this.#isSameElsewhere) for (const known of [this.#programs, this.#texts]) known.clear();
    for (const known of [this.#remembered, this.#blocked, this.circular]) known.clear();
    let count = 0;
    for (const [index, { grid }] of this.workbook.sheets.entries()) {
      const values = this.sheets[index]!;
      for (const [row, column, cell] of grid.cells()) {
        if (cell.value !== undefined) values.set(row, column, plain(cell.value));
        if (cell.formula !== undefined || cell.table) this.#formulas.place(index, row, column, cell);
        if (++count % 2000 === 0) yield;
      }
    }
    this.#placed = true;
  }

  *#build(): Generator<void, void> {
    const formulas = [...this.#formulas];
    let count = 0;
    for (const formula of formulas) {
      this.#formulas.compile(formula);
      if (++count % 500 === 0) yield;
    }
    if (this.#missing.size) return;
    const unknown: Formula[] = [];
    for (const formula of formulas) {
      this.#formulas.link(formula);
      if (!this.#isKnown(formula)) unknown.push(formula);
      if (++count % 200 === 0) yield;
    }
    this.#built = this.#isSameElsewhere = true;
    for (const formula of unknown) {
      this.#schedule.mark(formula);
      if (++count % 2000 === 0) yield;
    }
    // A formula that is there has either what it had, or is marked, and with it those that use it.
    this.#schedule.newRound();
    for (const { sheet, row, column } of [...this.#touched, ...this.#last?.filled() ?? []]) {
      const formula = this.#formulas.at(sheet, row, column);
      if (!formula) this.#schedule.touch(sheet, row, column);
      else if (!this.#last) this.#schedule.mark(formula);
    }
    this.#touched = [];
    this.#all = false;
    this.#last = undefined;
  }

  // Whether a formula has its result from before, or from the file.
  #isKnown(formula: Formula): boolean {
    const { sheet, row, column, kind, program } = formula, values = this.sheets[sheet]!;
    const mayKeep = !this.#all || program!.foreign;
    if (!this.#last) return mayKeep && !program!.volatile && values.get(row, column) !== undefined;
    const filled = kind === 'spill' ? this.#last.areaAt(sheet, row, column) : undefined;
    if (filled && filled.top === row && filled.left === column) {
      if (!this.#isFree(formula, filled)) return false;
      this.#formulas.spread(formula, filled);
      eachCell(filled, (r, c) => this.#formulas.fill(formula, r, c));
    }
    eachCell(formula.area, (r, c) => {
      if (this.#formulas.at(sheet, r, c) === formula) values.set(r, c, this.#last!.value(sheet, r, c));
    });
    return mayKeep && this.#last.holdsFor(formula);
  }

  #programOf({ text, sheet, row, column, kind }: Formula): Program {
    // Names may be those of one sheet, and [Column] is of the table around the formula: these are not shared as widely.
    const where = text.includes('[') ? `${sheet}!${row}:${column}` : this.#directory.hasSheetNames ? `${sheet}!` : '';
    const key = `${kind === 'cell' ? '' : '{'}${where}${relativeKey(text, row, column)}`;
    let program = this.#programs.get(key);
    if (!program) {
      if (this.#parsed?.text !== text) this.#parsed = { text, node: tryParse(text) };
      program = compile(this.#parsed.node, { row, column }, sheet, kind !== 'cell', this);
      this.#programs.set(key, program);
    }
    return program;
  }

  // ---- calculating ----

  *#run(): Generator<void, void> {
    if (!this.#placed) yield* this.#place();
    if (!this.#built) yield* this.#build();
    if (this.#missing.size) return;
    this.#spills.clear();
    for (let round = 1; ; round++) {
      yield* this.#inOrder();
      for (const left of this.#schedule.dirty) { // those that wait for each other, also what is added to them meanwhile
        yield* this.#follow(left);
        yield* this.#inOrder();
      }
      if (!this.#spread || round >= MOST_SPILLS) break;
      // OFFSET and INDIRECT may have looked at cells that got their values later: nobody knew that these would be filled.
      this.#spread = false;
      this.#relink(() => [...this.#formulas.volatile].filter(({ program }) => LATE.some((name) => program!.functions.has(name))));
    }
    if (this.circular.size && this.workbook.calculation.iterate) yield* this.#iterate();
  }

  // Calculates what needs nothing that is still to be calculated, until there is no such formula.
  *#inOrder(): Generator<void, void> {
    let formula: Formula | undefined;
    for (let count = 1; (formula = this.#schedule.next()); count++) {
      const result = this.#calculate(formula);
      if (result instanceof NotYet) this.#schedule.wait(formula, this.#unknownIn(result.area));
      else this.#finish(formula, result);
      if (count % 32 === 0 || performance.now() >= this.#until) yield;
    }
  }

  #calculate({ program, sheet, row, column, kind }: Formula): Result | NotYet {
    try {
      const at: At = { book: this, sheet, row, column, array: kind !== 'cell' };
      const result = program!.run(at);
      return kind === 'cell' && result instanceof Reference ? crossing(result, at) : result instanceof Reference ? this.#matrixOf(result) : result;
    } catch (problem) {
      if (problem instanceof NotYet) return problem;
      if (isTooMuch(problem)) return NUM;
      throw problem;
    }
  }
  #matrixOf({ areas }: Reference): Value | Matrix {
    return areas.length !== 1 ? VALUE : isCell(areas[0]!) ? this.read(areas[0]!.sheet, areas[0]!.top, areas[0]!.left) : this.matrix(areas[0]!);
  }

  #unknownIn({ sheet, top, left, bottom, right }: Area): Formula[] {
    const found = new Set<Formula>();
    this.sheets[sheet]!.each(top, left, bottom, right, (value, row, column) => {
      if (value === PENDING) found.add(this.#formulas.at(sheet, row, column)!);
    });
    return [...found];
  }

  // Calculates a formula after those it turns out to need. Used when every formula left waits for another one.
  *#follow(start: Formula): Generator<void, void> {
    const stack = [start];
    const tried: number[] = [];            // where in the stack those are that wait for the ones above them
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
      const result = this.#calculate(formula);
      if (!(result instanceof NotYet)) this.#finish(formula, result);
      else {
        const needed = this.#unknownIn(result.area);
        const first = Math.min(...needed.slice(0, MOST_AT_ONCE).map((one) => place.get(one) ?? Infinity));
        if (first === Infinity) {
          for (const one of needed.slice(0, MOST_AT_ONCE).reverse()) stack.push(one);
        } else {
          const bottom = tried[first]!;
          for (const at of tried.slice(first)) {
            const one = stack[at]!;
            this.#finish(one, this.workbook.calculation.iterate ? one.previous[0] ?? 0 : 0);
            this.circular.add(one);
          }
          drop(first);
          stack.length = bottom;
        }
      }
      if (count % 32 === 0 || performance.now() >= this.#until) yield;
    }
  }

  // Calculates what is in circles, and what depends on it, over and over until it changes little.
  *#iterate(): Generator<void, void> {
    const { maxIterations = 100, maxChange = 0.001 } = this.workbook.calculation;
    const list = new Set(this.circular);
    for (const formula of list) eachCell(formula.area, (row, column) => this.usersOf(formula.sheet, row, column).forEach((user) => list.add(user)));
    const order = [...list].sort((a, b) => a.sheet - b.sheet || a.row - b.row || a.column - b.column);
    for (let i = 0; i < maxIterations; i++) {
      let change = 0;
      for (const formula of order) {
        const values = this.sheets[formula.sheet]!;
        const old = values.get(formula.row, formula.column);
        const result = this.#calculate(formula) as Result;
        const value = this.#fitted(formula, result);
        eachCell(formula.area, (row, column) => values.set(row, column, value(row, column)));
        const now = values.get(formula.row, formula.column);
        if (now !== old) change = Math.max(change, typeof now === 'number' && typeof old === 'number' ? Math.abs(now - old) : Infinity);
        this.#noteChange(formula.sheet, formula.row, formula.column);
        yield;
      }
      if (change <= maxChange) break;
    }
  }

  // ---- results into cells ----

  #finish(formula: Formula, result: Result): void {
    const { sheet, kind, row, column } = formula;
    const values = this.sheets[sheet]!;
    if (kind === 'spill') return this.#spill(formula, result);
    if (kind === 'cell') {
      const value = this.#shown(formula, single(result));
      values.set(row, column, value);
      this.#schedule.complete(formula);
      if (value !== formula.previous[0]) this.#noteChange(sheet, row, column);
      formula.previous = NOTHING;
      return;
    }
    const value = this.#fitted(formula, result);
    eachCell(formula.area, (r, c) => {
      if (this.#formulas.at(sheet, r, c) === formula) values.set(r, c, value(r, c));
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
    return roundAsShown(value, formatAt(this.workbook, this.workbook.sheets[sheet]!, row, column).number);
  }

  #spill(formula: Formula, result: Result): void {
    const { sheet, row, column, area: old } = formula;
    const values = this.sheets[sheet]!;
    const matrix = result instanceof Matrix ? result : Matrix.column([single(result)]);
    let area: Area = { sheet, top: row, left: column, bottom: row + matrix.rows - 1, right: column + matrix.columns - 1 };
    let value = this.#fitted(formula, matrix);
    this.#blocked.delete(formula);
    formula.wanted = undefined;
    if (matrix.size === 0) [area, value] = [{ ...area, bottom: row, right: column }, () => CALC];
    else if (area.bottom >= MAX_ROWS || area.right >= MAX_COLUMNS || areaSize(area) > LARGEST_SPILL || !this.#formulas.mayFill(formula, area) || !this.#isFree(formula, area)) {
      formula.wanted = area;
      this.#blocked.add(formula);
      [area, value] = [{ ...area, bottom: row, right: column }, () => SPILL];
    }
    // Those who use the cells it had are told first, then the ones it no longer has are emptied and the new ones filled.
    this.#schedule.complete(formula);
    this.#schedule.newRound();
    this.#formulas.spread(formula, area);
    eachCell(old, (r, c) => {
      if (!contains(area, sheet, r, c)) this.#release(formula, r, c);
    });
    const spills = (this.#spills.get(formula) ?? 0) + 1;
    this.#spills.set(formula, spills);
    eachCell(formula.area, (r, c) => {
      values.set(r, c, value(r, c));
      if (contains(old, sheet, r, c)) return;
      this.#formulas.fill(formula, r, c);
      this.#spread = true;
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
      const mine = cached && contains({ sheet, ...cached }, sheet, r, c) && !this.#typed.has(keyOf({ sheet, row: r, column: c }));
      if (cell.formula !== undefined || cell.table || (cell.value !== undefined && !mine)) return false;
    }
    let free = true;
    if (!isCell(area)) eachCell(area, (r, c) => (free &&= (this.#formulas.at(sheet, r, c) ?? formula) === formula));
    return free;
  }

  // ---- for what-if tables ----

  suppose(target: CellAddress, inputs: readonly Area[], values: readonly Value[], at: CellAddress): Value {
    return supposing(inputs, this.#formulas.at(at.sheet, at.row, at.column), this, (given) => given(values, target.sheet, target.row, target.column));
  }
  formulaIn(sheet: number, row: number, column: number): Formula | undefined {
    return this.#formulas.at(sheet, row, column);
  }
  attempt(formula: Formula): { readonly value: (row: number, column: number) => Value } | { readonly needs: readonly Formula[] } {
    const result = this.#calculate(formula);
    return result instanceof NotYet ? { needs: this.#unknownIn(result.area) } : { value: this.#fitted(formula, result) };
  }
}

// ---- helpers ----

// A cell as one number.
const keyOf = ({ sheet, row, column }: CellAddress): number => (sheet * MAX_ROWS + row) * MAX_COLUMNS + column;
const cellOf = (key: number): CellAddress => {
  const line = Math.floor(key / MAX_COLUMNS);
  return { sheet: Math.floor(line / MAX_ROWS), row: line % MAX_ROWS, column: key % MAX_COLUMNS };
};

const plain = (value: CellValue | undefined): Scalar | undefined => (isRichText(value) ? plainText(value) : value);

function single(result: Result): Value {
  if (result instanceof Matrix) return result.size ? result.at(0, 0) : CALC;
  return result instanceof Lambda ? CALC : result instanceof Reference ? VALUE : result ?? null;
}
